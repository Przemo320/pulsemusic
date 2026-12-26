-- Pulse Music 1.1 • uzupełnienie istniejącej bazy. Wykonanie jest powtarzalne.
BEGIN;
ALTER TABLE music.accounts ADD COLUMN IF NOT EXISTS locked_at timestamptz;
CREATE TABLE IF NOT EXISTS music.public_catalog (
 id text PRIMARY KEY, title text NOT NULL, artist text NOT NULL, album text NOT NULL DEFAULT '',
 url text NOT NULL, format text NOT NULL, duration_ms int, credit text, cover text,
 published boolean NOT NULL DEFAULT true, position bigint GENERATED ALWAYS AS IDENTITY,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (url LIKE 'https://%'), CHECK (length(title) BETWEEN 1 AND 200),
 CHECK (length(artist) BETWEEN 1 AND 200), CHECK (duration_ms IS NULL OR duration_ms > 0)
);
CREATE TABLE IF NOT EXISTS music.admin_log (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor uuid REFERENCES music.accounts(id) ON DELETE SET NULL, action text NOT NULL, target text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS music.pulse_versions (version int PRIMARY KEY);
INSERT INTO music.public_catalog (id,title,artist,album,url,format,duration_ms,credit)
SELECT * FROM (VALUES
('cc0-67535751','Walc As-dur, op. 69 nr 1','Fryderyk Chopin','Fortepian','https://upload.wikimedia.org/wikipedia/commons/b/bc/Waltz_Op._69_no._1_in_A_flat_major.mp3','mp3',248430,'https://commons.wikimedia.org/wiki/File:Waltz_Op._69_no._1_in_A_flat_major.mp3'),
('cc0-62687174','Nokturn c-moll, nr 21','Fryderyk Chopin · Diana Hughes','Fortepian','https://upload.wikimedia.org/wikipedia/commons/a/a0/Chopin_Nocturne_21_in_C_minor_Posthumous_Diana_Hughes.ogg','ogg',193072,'https://commons.wikimedia.org/wiki/File:Chopin_Nocturne_21_in_C_minor_Posthumous_Diana_Hughes.ogg'),
('cc0-44331541','Walc a-moll, op. 34 nr 2','Fryderyk Chopin','Fortepian','https://upload.wikimedia.org/wikipedia/commons/6/62/Chopin_-_Waltz_op._34_no_2.ogg','ogg',303148,'https://commons.wikimedia.org/wiki/File:Chopin_-_Waltz_op._34_no_2.ogg'),
('cc0-22306742','Wariacje Goldbergowskie · Aria','Johann Sebastian Bach','Barok','https://upload.wikimedia.org/wikipedia/commons/a/af/Bach%2C_Goldberg_Variations%2C_Aria_%28Musopen_version%29.ogg','ogg',287056,'https://commons.wikimedia.org/wiki/File:Bach,_Goldberg_Variations,_Aria_(Musopen_version).ogg'),
('cc0-22093033','Jesus bleibet meine Freude, BWV 147','J.S. Bach · Orchestra Gli Armonici','Barok','https://upload.wikimedia.org/wikipedia/commons/2/27/Bach%2C_BWV_147%2C_10._Jesus_bleibet_meine_Freude.ogg','ogg',202266,'https://commons.wikimedia.org/wiki/File:Bach,_BWV_147,_10._Jesus_bleibet_meine_Freude.ogg'),
('cc0-22399206','Na stepach Azji Środkowej','Aleksandr Borodin · Musopen Symphony Orchestra','Orkiestra','https://upload.wikimedia.org/wikipedia/commons/b/be/Alexander_Borodin_-_In_The_Steppes_Of_Central_Asia.ogg','ogg',458240,'https://commons.wikimedia.org/wiki/File:Alexander_Borodin_-_In_The_Steppes_Of_Central_Asia.ogg'),
('cc0-22251116','Koncert obojowy d-moll, op. 9 nr 2 · I','Tomaso Albinoni','Barok','https://upload.wikimedia.org/wikipedia/commons/0/0c/Albinoni%2C_Concerto_for_Oboe_and_Strings_No._2_in_D_minor%2C_Op._9%2C_I._Allegro_e_con_presto.ogg','ogg',229616,'https://commons.wikimedia.org/wiki/File:Albinoni,_Concerto_for_Oboe_and_Strings_No._2_in_D_minor,_Op._9,_I._Allegro_e_con_presto.ogg'),
('cc0-22251152','Koncert obojowy d-moll, op. 9 nr 2 · II','Tomaso Albinoni','Barok','https://upload.wikimedia.org/wikipedia/commons/d/da/Albinoni%2C_Concerto_for_Oboe_and_Strings_No._2_in_D_minor%2C_Op._9%2C_II._Adagio.ogg','ogg',257750,'https://commons.wikimedia.org/wiki/File:Albinoni,_Concerto_for_Oboe_and_Strings_No._2_in_D_minor,_Op._9,_II._Adagio.ogg'),
('cc0-22251182','Koncert obojowy d-moll, op. 9 nr 2 · III','Tomaso Albinoni','Barok','https://upload.wikimedia.org/wikipedia/commons/3/38/Albinoni%2C_Concerto_for_Oboe_and_Strings_No._2_in_D_minor%2C_Op._9%2C_III._Allegro.ogg','ogg',205322,'https://commons.wikimedia.org/wiki/File:Albinoni,_Concerto_for_Oboe_and_Strings_No._2_in_D_minor,_Op._9,_III._Allegro.ogg'),
('cc0-67535618','Allegro de concert A-dur, op. 46','Fryderyk Chopin','Fortepian','https://upload.wikimedia.org/wikipedia/commons/a/a0/Allegro_de_Concert_Op._46_in_A_Major.mp3','mp3',760038,'https://commons.wikimedia.org/wiki/File:Allegro_de_Concert_Op._46_in_A_Major.mp3'),
('cc0-22252301','Sonatina nr 1 · Allegro','Muzio Clementi · Alessio Cesaroni','Fortepian','https://upload.wikimedia.org/wikipedia/commons/e/e7/Clementi%2C_Sonatina_N.1_-_1_Mov._Allegro.ogg','ogg',44867,'https://commons.wikimedia.org/wiki/File:Clementi,_Sonatina_N.1_-_1_Mov._Allegro.ogg')
) AS starter(id,title,artist,album,url,format,duration_ms,credit)
WHERE NOT EXISTS (SELECT 1 FROM music.pulse_versions WHERE version=2)
ON CONFLICT DO NOTHING;
INSERT INTO music.pulse_versions VALUES (2) ON CONFLICT DO NOTHING;
COMMIT;
