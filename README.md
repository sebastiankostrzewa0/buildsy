# Buildsy — MVP

Agent AI do zakupów materiałów budowlanych. Wpisz zapytanie w naturalnym
języku (materiał, ilość, lokalizacja, termin), a Buildsy przeszuka katalog
hurtowni i zwróci uszeregowane porównanie ofert z możliwością złożenia
zamówienia.

To jest MVP na przykładowych, ręcznie przygotowanych danych (fikcyjne
hurtownie i cenniki) — logika parsowania, wyszukiwania, rankingu i zapisu
zamówień jest w pełni działająca.

## Stack

- Next.js 14 (App Router) + TypeScript
- PostgreSQL przez Prisma (Vercel Postgres / Neon / dowolny hostowany Postgres)
  z rozszerzeniem **pgvector** (dopasowanie semantyczne materiałów)
- Tailwind CSS
- Anthropic SDK (Claude API) z fallbackiem po słowach kluczowych
- OpenAI embeddings (`text-embedding-3-small`) do dopasowania materiału
  niezależnie od języka zapytania — opcjonalne, z fallbackiem do keywords

## Uruchomienie lokalne

Potrzebujesz bazy PostgreSQL — najprościej użyć tego samego Vercel
Postgres/Neon, którego użyjesz na produkcji (jeden connection string do
wszystkiego), albo lokalnej instancji (np. przez Docker):

```bash
docker run --name buildsy-db -e POSTGRES_PASSWORD=buildsy -e POSTGRES_DB=buildsy -p 5432:5432 -d postgres:16
```

Następnie:

```bash
npm install
cp .env.example .env   # uzupełnij DATABASE_URL (i opcjonalnie ANTHROPIC_API_KEY)
npm run dev
```

Otwórz [http://localhost:3000](http://localhost:3000).

Przy pierwszym uruchomieniu (`npm run dev` lub `npm run build`) schemat jest
synchronizowany (`prisma db push`) i baza jest automatycznie seedowana
przykładowymi danymi (15 hurtowni, 9 kategorii materiałów, kilkadziesiąt
ofert). Kolejne uruchomienia nie nadpisują danych/zamówień — seed uruchamia
się tylko, gdy tabela `suppliers` jest pusta.

Żeby ręcznie zresetować i ponownie zaseedować bazę:

```bash
npm run seed
```

(`npm run seed`, bez `--if-empty`, zawsze czyści i seeduje od nowa.)

## Deploy na Vercel

1. **Dodaj bazę danych** — w panelu projektu na Vercel: `Storage` → `Create
   Database` → `Postgres` (lub połącz zewnętrzny Neon przez Vercel
   Marketplace). Vercel wystawi kilka zmiennych środowiskowych.
2. **Ustaw zmienne środowiskowe** projektu (`Settings` → `Environment
   Variables`):
   - `DATABASE_URL` — connection string **bezpośredni, bez poolera**
     (zwykle wartość `POSTGRES_URL_NON_POOLING`). Używamy jednego URL-a i do
     builda (`prisma db push`), i do runtime — prościej, mniej podatne na
     błędy konfiguracji niż osobny pooled/direct URL. Dla ruchu na poziomie
     MVP jest to wystarczające.
   - `ANTHROPIC_API_KEY` — opcjonalnie, klucz do Claude API (bez niego
     działa fallback po słowach kluczowych)
3. **Deploy** — Vercel wykryje Next.js automatycznie i użyje komendy
   `npm run build` z `package.json`, która przed buildem synchronizuje
   schemat (`prisma db push`) i zaseeduje bazę przy pierwszym uruchomieniu
   (`--if-empty`, więc kolejne deploye tego nie powtarzają).

Uwaga: `prisma db push` przy każdym buildzie jest OK dla MVP (brak
formalnych migracji), ale przy realnych danych produkcyjnych warto docelowo
przejść na `prisma migrate deploy` i osobny pooled connection string dla
runtime (żeby nie wyczerpać limitu połączeń na Postgresie).

## Klucz Claude API (opcjonalny)

`/api/parse-query` używa Claude API (`ANTHROPIC_API_KEY`) do parsowania
zapytań w naturalnym języku. **Bez klucza aplikacja nadal w pełni działa** —
automatycznie włącza się fallback oparty o dopasowanie słów kluczowych z
`materials.keywords`. Interfejs pokazuje wtedy plakietkę „Tryb fallback (bez
Claude API)" przy wynikach.

## Prototyp: dopasowanie semantyczne + agent outreach + mapowanie dostawców

Trzy rzeczy dodane ponad bazowy MVP, myślane pod dalszą rozbudowę (nie
produkcyjne):

**Dopasowanie semantyczne materiałów.** `materials.embedding` (pgvector,
`vector(1536)`) + `OPENAI_API_KEY` pozwalają dopasować zapytanie do materiału
przez podobieństwo kosinusowe zamiast tylko `materials.keywords` — działa
więc też dla zapytań w innym języku niż polski. Bez klucza (albo gdy seed
zrobiono bez niego) dopasowanie wraca do keywords, tak jak zawsze. Lokalnie
wymaga rozszerzenia `vector` w Postgresie (`apt install postgresql-16-pgvector`
na Ubuntu/Debian; Neon/Vercel Postgres mają je wbudowane — wystarczy
`CREATE EXTENSION vector`, co robi `prisma db push` z `extensions = [vector]`
w schemacie).

**Agent outreach (`/api/outreach`) — realna wysyłka z fallbackiem do
symulacji.** Agent (Claude) szkicuje e-mail RFQ. Jeśli kontakt wygląda na
e-mail i masz skonfigurowany Resend (zob. sekcja niżej) — wysyła
**prawdziwego** e-maila i czeka na prawdziwą odpowiedź dostawcy (status
`sent` w `outreach_messages`, widoczny w zakładce „Agent"); żadna oferta nie
powstaje, dopóki odpowiedź faktycznie nie przyjdzie. Bez tej konfiguracji (albo
gdy kontakt to telefon, albo wysyłka się nie uda) wraca do **symulacji**
dokładnie jak wcześniej: liczby losowane wokół średniej ceny istniejących
ofert, tekst renderowany przez Claude, od razu tworzy `Supplier`/`Offer`
oznaczone `source: "agent_outreach"` — widoczne w UI jako plakietka „Dodane
przez agenta". Każde zapytanie (realne i symulowane) jest logowane w tabeli
`outreach_messages` i widoczne w zakładce „Agent" (`/agent`) — kiedy
wysłano, jaki status, kiedy odpowiedziano.

**Mapowanie dostawców (`/api/discover-suppliers`).** Przycisk „Mapuj
hurtownie w pobliżu" w panelu agenta — szuka REALNYCH hurtowni w okolicy
podanej lokalizacji przez wbudowane w Claude API wyszukiwanie w sieci
(`web_search_20250305`, z `user_location` ustawionym na podane miasto) i od
razu **trwale zapisuje** znalezionych do tabeli `suppliers`
(`source: "agent_discovered"`, `contact_status: "new"`) — katalog dostawców
rośnie z każdym mapowaniem, nie znika po odświeżeniu strony. Widoczne w
zakładce „Agent".
Wymaga: `ANTHROPIC_API_KEY`. Web search jest domyślnie **włączony** dla
każdej organizacji w [Claude Console](https://platform.claude.com/settings/capabilities)
— admin może go tam wyłączyć albo ograniczyć do wybranych domen, ale nic nie
trzeba samemu włączać. Bez klucza panel pokazuje czytelny komunikat i
pozwala dodać dostawcę ręcznie, tak jak wcześniej. Znalezionych kandydatów
trzeba zweryfikować przed wysłaniem zapytania — model czasem się myli, mimo
że korzysta z realnych wyników wyszukiwania. Koszt: ok. $10 za 1000
wyszukiwań + tokeny, więc wywoływane tylko na klik użytkownika, nigdy
automatycznie. Nie mieliśmy w tym środowisku klucza Anthropic, więc ta
ścieżka jest zweryfikowana przez code review i strukturę odpowiedzi API, nie
przez żywe wywołanie — przy pierwszym realnym teście sprawdź dokładnie
format błędów.

## Realna wysyłka i odbiór e-maili (Resend)

Agent może naprawdę wysyłać zapytania ofertowe i odbierać odpowiedzi — ale to
jedyna część appki, która wymaga Twojej własnej domeny (nie da się tego
zrobić samym kluczem API, bo wysyłka/odbiór e-maili wymaga zweryfikowanej
domeny z odpowiednimi rekordami DNS). **Bez tej konfiguracji agent dalej
działa w 100%** — po prostu symuluje odpowiedź, tak jak dotąd.

Krok po kroku (wszystko w [resend.com](https://resend.com), darmowy plan
wystarcza na testy):

1. **Załóż konto i dodaj domenę** — `Domains` → `Add Domain`, wpisz swoją
   domenę (albo subdomenę, np. `mail.twoja-domena.pl`, żeby nie ryzykować
   reputacji głównej domeny).
2. **Dodaj rekordy DNS**, które Resend pokaże (SPF, DKIM, zwykle też DMARC) —
   u swojego dostawcy domeny. Weryfikacja zwykle trwa od minut do ~godziny.
3. **Włącz Resend Inbound** dla subdomeny, na którą mają przychodzić
   odpowiedzi dostawców (może być inna niż domena nadawcza, np.
   `reply.twoja-domena.pl`) — `Domains` → ta domena → `Receiving`, Resend
   poda rekord MX do dodania.
4. **Dodaj webhook** — `Webhooks` → `Add Webhook`: URL to
   `https://twoja-appka.vercel.app/api/webhooks/resend-inbound`, event:
   `email.received`. Resend pokaże **Signing Secret** — to idzie do
   `RESEND_WEBHOOK_SECRET`.
5. **Wygeneruj klucz API** — `API Keys` → `Create API Key` → `RESEND_API_KEY`.
6. **Uzupełnij zmienne środowiskowe** (patrz `.env.example`):
   `RESEND_API_KEY`, `RESEND_FROM_EMAIL` (adres na zweryfikowanej domenie z
   kroku 1), `RESEND_REPLY_DOMAIN` (subdomena z kroku 3, sama nazwa domeny
   bez `outreach+ID@`), `RESEND_WEBHOOK_SECRET` (z kroku 4).

Mechanizm dopasowania odpowiedzi: każdy wysłany e-mail ma `Reply-To`
ustawiony na `outreach+{id}@twoja-reply-domena.pl` — gdy dostawca odpowie
(nawet w wątku, "Re: Re:"), Resend dostarczy to na webhook, który wyciąga
`{id}` z adresu i dopasowuje bez zgadywania po temacie. Treść odpowiedzi
parsuje Claude (`lib/parseSupplierReply.ts`) — jeśli nie znajdzie ceny,
**nie tworzy** oferty z domysłu, tylko zapisuje surową treść do ręcznego
przejrzenia w zakładce „Agent".

Nie mieliśmy w tym środowisku gotowej domeny, więc cała ścieżka realnej
wysyłki/odbioru jest zweryfikowana przez przegląd kodu i typy z SDK Resend
(wersja w `package.json`), nie przez żywe wysłanie i odebranie e-maila.
Pierwszy prawdziwy test zrób na mało istotnym adresie, zanim ruszysz z
realnymi hurtowniami.

## Struktura

```
prisma/schema.prisma   # schemat bazy (suppliers, materials, offers, queries, orders)
prisma/seed.ts         # dane przykładowe
src/app/                # strony (App Router) + API routes
src/components/         # komponenty UI
src/lib/                # logika: Prisma client, Claude API, fallback, ranking
src/types/               # wspólne typy TS
```

## Skrypty

- `npm run dev` — uruchamia bazę (generate + push + seed-if-empty) i dev server
- `npm run build` — jw. + build produkcyjny (używane też przez Vercel)
- `npm run seed` — wymusza pełny reset i ponowne zaseedowanie bazy
- `npm run db:push` — synchronizuje schemat Prisma z bazą

## Czego brakuje celowo (poza zakresem MVP)

- Autentykacja/logowanie (single-user)
- Integracja płatności
- Panel dla hurtowni (dane wchodzą tylko przez seed)
- Formalne migracje Prisma (`db push` wystarcza na etapie MVP)
- WhatsApp jako kanał outreach (dziś tylko e-mail przez Resend + symulacja
  jako fallback) — patrz sekcja „Realna wysyłka i odbiór e-maili" wyżej
- Płatności/finansowanie, weryfikacja dostawców, multi-waluta/multi-region
