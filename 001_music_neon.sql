-- Migracja początkowa. Uruchom raz w pustym schemacie przez Neon SQL Editor
-- lub przez bezpośrednie połączenie migracyjne. Aplikacja używa puli.
BEGIN;
CREATE SCHEMA music;
REVOKE ALL ON SCHEMA music FROM PUBLIC;
SET LOCAL search_path = music, pg_catalog;

CREATE TABLE accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL CHECK (email = btrim(email) AND length(email) BETWEEN 3 AND 254),
    password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
    created_at timestamptz NOT NULL DEFAULT now(),
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE UNIQUE INDEX accounts_email_ci ON accounts (lower(email));

-- Jeden losowy refresh token na urządzenie. Rotacja zmienia skrót w tym wierszu.
CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    device_id uuid NOT NULL,
    refresh_digest bytea NOT NULL UNIQUE CHECK (octet_length(refresh_digest) = 32),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    UNIQUE (user_id, device_id),
    CHECK (expires_at > created_at)
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- Dziennik synchronizacji pełni też rolę rejestru przyjętych operacji.
-- Backend w transakcji blokuje wiersz accounts przez SELECT ... FOR UPDATE.
-- Najpierw sprawdza op_id i skrót kanonicznego żądania, potem waliduje operację.
-- UPDATE music.accounts SET revision = revision + 1 WHERE id = $1 RETURNING revision;
-- W tej samej transakcji zapisuje zdarzenie i aktualizuje stan encji.
-- Jedna zaakceptowana operacja to jedna rewizja. Ponowienie nie zmienia rewizji.
-- Odczyt zmian zawsze WHERE user_id = $1 AND revision > $2 ORDER BY revision LIMIT $3.
-- W MVP nie usuwamy zdarzeń ani znaczników usunięcia. Przed retencją wdrożyć snapshot.
CREATE TABLE sync_events (
    user_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    revision bigint NOT NULL CHECK (revision > 0),
    op_id uuid NOT NULL,
    request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
    kind text NOT NULL CHECK (kind IN (
        'like.set', 'playlist.create', 'playlist.rename', 'playlist.delete',
        'item.add', 'item.move', 'item.remove'
    )),
    -- Tylko zatwierdzone pola domenowe. API stosuje listę dozwolonych pól
    -- także dla zagnieżdżonych obiektów. Bez tokenów i adresów strumieni.
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, revision),
    UNIQUE (user_id, op_id)
);

-- Katalog jest prywatny dla konta. Dwa różne źródła mogą używać tego samego ID.
CREATE TABLE tracks (
    user_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9_]{0,31}$'),
    source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 512),
    title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 512),
    artist text NOT NULL CHECK (length(btrim(artist)) BETWEEN 1 AND 512),
    album text CHECK (length(album) <= 512),
    duration_ms integer CHECK (duration_ms > 0),
    artwork_id text CHECK (length(artwork_id) BETWEEN 1 AND 512),
    PRIMARY KEY (user_id, source, source_id)
);

-- liked=false jest zapisem wycofania polubienia.
CREATE TABLE likes (
    user_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    source text NOT NULL,
    source_id text NOT NULL,
    liked boolean NOT NULL,
    revision bigint NOT NULL,
    PRIMARY KEY (user_id, source, source_id),
    FOREIGN KEY (user_id, source, source_id)
        REFERENCES tracks (user_id, source, source_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, revision) REFERENCES sync_events (user_id, revision) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX likes_visible ON likes(user_id, revision DESC) WHERE liked;

-- Identyfikatory list i wpisów tworzy telefon, także offline.
CREATE TABLE playlists (
    user_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    id uuid NOT NULL,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
    revision bigint NOT NULL,
    deleted_at timestamptz,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, revision) REFERENCES sync_events (user_id, revision) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX playlists_visible ON playlists(user_id, revision DESC)
    WHERE deleted_at IS NULL;

-- Niezależne ID wpisu umożliwia wielokrotne dodanie tego samego nagrania.
-- Pozycja jest kluczem leksykograficznym nadawanym przez serwer.
-- Odczyt wpisów wymaga także sprawdzenia playlists.deleted_at IS NULL.
CREATE TABLE playlist_items (
    user_id uuid NOT NULL,
    playlist_id uuid NOT NULL,
    id uuid NOT NULL,
    source text NOT NULL,
    source_id text NOT NULL,
    sort_key text COLLATE "C" NOT NULL CHECK (sort_key ~ '^[0-9A-Za-z]+$'),
    revision bigint NOT NULL,
    deleted_at timestamptz,
    PRIMARY KEY (user_id, playlist_id, id),
    FOREIGN KEY (user_id, playlist_id)
        REFERENCES playlists (user_id, id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, source, source_id)
        REFERENCES tracks (user_id, source, source_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, revision) REFERENCES sync_events (user_id, revision) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX playlist_items_order ON playlist_items(user_id, playlist_id, sort_key, id)
    WHERE deleted_at IS NULL;
CREATE INDEX playlist_items_track ON playlist_items(user_id, source, source_id);
COMMIT;
