# Pulse Music 1.1 • administracja i odtwarzanie

Wersja do nałożenia na projekt serwera. Zachowuje stronę konta, synchronizację, ustawienia hostingu, import metadanych Spotify oraz obsługę adresów aktualizacji APK. Nie zawiera APK ani kluczy.

## Jak zaktualizować serwer

1. Zrób kopię bazy lub utwórz gałąź testową w Neon. Skopiuj **zawartość** katalogu `serwer` z ZIP do katalogu repozytorium zawierającego `package.json`. Zachowaj swoje ustawienia, folder `.git` i istniejące pliki `public/updates`, jeśli je masz.
2. Na dotychczasowym Renderze pozostaw `DATABASE_URL` z Neon (adres puli z `-pooler` i `sslmode=require`), dotychczasowy `JWT_SECRET` (min. 32 znaki) i adres strony `PUBLIC_URL` np. `https://pulse.passionateprogrammers.pl`. Nie umieszczaj sekretów w ZIP, aplikacji ani repozytorium. Dotychczasowe `SELF_PING` i `SPOTIFY_ENABLED` pozostają obsługiwane. Streaming działa również z `SELF_PING=false`.
3. Dla **istniejącej bazy** pomiń skrypt 001. Tylko przy tworzeniu nowej bazy uruchom raz `001_music_neon.sql` w Neon SQL Editor. Przy starcie serwer sam stosuje `002_streaming.sql` w transakcji i zapisuje numer migracji. Jeśli rola aplikacji nie ma uprawnień do zmiany tabel, wykonaj 002 ręcznie jako właściciel tabel w tej samej bazie i nadaj roli aplikacji dostęp do nowych tabel i sekwencji. Usunięte nagrania startowe nie powrócą po restarcie.
4. Wyślij zmienione pliki do swojego repozytorium podłączonego do Render. Przy wdrożeniu Docker użyj dołączonego Dockerfile. Przy natywnym Node wybierz Node 22.14+ lub 24, polecenie budowania `npm ci --include=dev && npm run build` i start `npm start`. Ścieżka health check to `/health`. Baza jest sprawdzana osobno pod `/ready`.
5. Otwórz `/sluchaj`. W katalogu jest 11 wpisów z Wikimedia Commons, wybranych na podstawie oznaczenia CC0 w metadanych nagrań. Nie potrzebujesz klucza API, aby z nich korzystać. Pierwsze otwarcie uśpionej usługi może potrwać. Serwer ponawia początkowe połączenie z Neon po błędach przejściowych.

## Pierwsze wejście do panelu

1. Użyj własnego konta Pulse albo utwórz je na stronie głównej. Otwórz `/admin` i zaloguj się. Gdy nie masz uprawnień, komunikat po poprawnym logowaniu poda UUID Twojego konta. Skopiuj sam UUID.
2. W Render → usługa → Environment dodaj `ADMIN_USER_ID` i wklej ten UUID. Możesz potwierdzić identyfikator w Neon SQL Editor, podając swój e-mail w poniższym zapytaniu.

```sql
SELECT id, email FROM music.accounts
WHERE lower(email) = lower('twoj-adres@example.org');
```

3. Zapisz zmiany, poczekaj na restart i zaloguj się w `/admin`. Bez ustawionego UUID serwer odmawia każdemu dostępu do danych administracyjnych. Nie ma domyślnego hasła. Sesja panelu trwa około 15 minut. Po zakończeniu kliknij „Wyloguj”. Aby wycofać dostęp, usuń zmienną i uruchom usługę ponownie.

W zakładce **Katalog** dodajesz, edytujesz, ukrywasz i usuwasz wpisy. „Sprawdź odsłuch” uruchamia podany adres w Twojej przeglądarce. Przy zmianie adresu nagrania użyj edycji, dzięki czemu playlisty zachowają identyfikator. Po usunięciu wpisu odwołania w prywatnych playlistach mogą pozostać bez działającego źródła.

W zakładce **Użytkownicy** wyszukasz konto po e-mailu, zakończysz jego sesje lub zablokujesz logowanie i synchronizację. Odblokowanie wymaga ponownego logowania użytkownika. Nie można zablokować własnego konta z panelu. Odtwarzacz i katalog są publiczne, więc zablokowanie konta nie odbiera dostępu do publicznych linków ani lokalnych danych na telefonie. **Dziennik** pokazuje ostatnie 40 operacji administracyjnych.

## Podłączenie Androida

W przeglądarce na telefonie wejdź na stronę **Słuchaj**, wybierz **Kopiuj link do aplikacji**. W Pulse przejdź do **Ustawienia → Źródła muzyki → Katalog JSON lub adres audio HTTPS**, wklej adres i zapisz. W wyszukiwarce wybierz **Katalog**. Na innych urządzeniach ustaw ten sam adres. Jeśli zmiany nie są jeszcze widoczne, odśwież katalog.

| Pole w aplikacji | Przykład po wdrożeniu pod dotychczasową domeną |
|---|---|
| Serwer Pulse | `https://pulse.passionateprogrammers.pl` |
| Katalog JSON | `https://pulse.passionateprogrammers.pl/v1/catalog` |

Jeśli używasz innej domeny, zmień ją w obu polach. W kliencie 1.1 adres katalogu jest ustawiany automatycznie. Ręczne wklejanie przydaje się w starszej aplikacji.

## Jak płynie dźwięk

- Przeglądarka lub telefon pobiera JSON z `GET /v1/catalog`. Neon przechowuje metadane oraz adresy HTTPS. Render nie pobiera plików audio, nie pośredniczy w ich przesyłaniu i nie zapisuje ich na dysku.
- Odtwarzacz łączy się bezpośrednio z hostem nagrania. Dostawca widzi adres IP słuchacza. Flaga `cache: false` wyłącza zapisywanie całych plików w pamięci podręcznej wcześniejszego klienta. Do odtwarzania wymagana jest sieć. Urządzenie może buforować odtwarzany fragment.
- Dodawaj tylko nagrania, na których publiczne udostępnianie masz zgodę, z hostów zezwalających na taki sposób użycia. Publiczny adres powinien zwracać bezpośrednio plik audio przez HTTPS, bez logowania, parametrów i przekierowań. Do przewijania najlepiej sprawdza się obsługa żądań Range. Dostępność i obsługa formatu zależą od źródła oraz urządzenia. Nie używaj linków zawierających tokeny. Linki do stron YouTube i Spotify nie są strumieniami audio.
- Dla startowych pozycji odnośnik przy każdym utworze prowadzi do strony źródłowej. Zewnętrzny plik może zostać przeniesiony lub usunięty. [Zasady Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/technical).
- Opcjonalnie w [Jamendo Developer](https://devportal.jamendo.com/) zarejestruj aplikację zgodnie z [warunkami usługi](https://devportal.jamendo.com/api_terms_of_use). Ustaw w Render `JAMENDO_CLIENT_ID` i zrestartuj serwer. Zakładka Jamendo pojawi się w odtwarzaczu WWW i w aplikacji 1.1. Wyszukiwanie używa /v1/discover?q=..., a ponowny odczyt konkretnego nagrania /v1/discover?id=... . Backend wysyła zapytanie o metadane do API dostawcy. Wyniki zawierają nazwę twórcy i odsyłacz do nagrania. Dodanie utworu do playlisty lub polubionych synchronizuje jego identyfikator i metadane. URL strumienia pozostaje tymczasowy. Sprawdzaj limity planu. Działanie podstawowego katalogu jest niezależne od Jamendo.

## Testy lokalne

```sh
npm ci
npm run build
npm test
node --import tsx test/local.ts
```

Ostatnie polecenie uruchamia na `http://127.0.0.1:15124` osobną, tymczasową bazę PGlite bez przypisanego administratora. Po zakończeniu procesu jej dane znikną. Testy API tworzą własne konta, sprawdzają role, blokady, sesje, migrację, zmiany katalogu, synchronizację i import. Test Jamendo używa symulowanej odpowiedzi. Test odsłuchu w Chromium wykonano na próbce lokalnej. Dostępność każdego z zewnętrznych źródeł sprawdź po wdrożeniu w swoim regionie.
