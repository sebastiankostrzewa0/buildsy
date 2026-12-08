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

**Agent outreach (`/api/outreach`).** Punkt wyjścia pod prawdziwą
automatyzację wysyłki zapytań do dostawców: agent (Claude) szkicuje e-mail
RFQ, a potem **symuluje** odpowiedź dostawcy (liczby losowane wokół średniej
ceny istniejących ofert, tekst renderowany przez Claude) i na tej podstawie
tworzy nowego `Supplier`/`Offer` oznaczonego `source: "agent_outreach"` —
widoczne w UI jako plakietka „Dodane przez agenta". **To nie wysyła
prawdziwych e-maili ani SMS-ów** — nie ma jeszcze integracji z realnym
kanałem (patrz `src/lib/outreach.ts`, `OutreachChannel` do zaimplementowania
osobno dla e-mail/WhatsApp). Każde zapytanie i symulowana odpowiedź są
logowane w tabeli `outreach_messages` do audytu.

**Mapowanie dostawców (`/api/discover-suppliers`).** Przycisk „Mapuj
hurtownie w pobliżu" w panelu agenta — szuka REALNYCH hurtowni w okolicy
podanej lokalizacji przez wbudowane w Claude API wyszukiwanie w sieci
(`web_search_20250305`, z `user_location` ustawionym na podane miasto).
Wymaga: `ANTHROPIC_API_KEY` **oraz** włączonego web search dla organizacji w
[Anthropic Console](https://console.anthropic.com) (ustawienie
administratora — samym kluczem API się tego nie włączy). Bez tego panel
pokazuje czytelny komunikat i pozwala dodać dostawcę ręcznie, tak jak wcześniej.
Znalezionych kandydatów trzeba zweryfikować przed wysłaniem zapytania —
model czasem się myli, mimo że korzysta z realnych wyników wyszukiwania.
Koszt: ok. $10 za 1000 wyszukiwań + tokeny, więc wywoływane tylko na klik
użytkownika, nigdy automatycznie. Nie mieliśmy w tym środowisku klucza z
włączonym web search, więc ta ścieżka jest zweryfikowana przez
code review i strukturę odpowiedzi API, nie przez żywe wywołanie — przy
pierwszym realnym teście sprawdź dokładnie format błędów.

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
- Realna wysyłka zapytań do dostawców (e-mail/WhatsApp) — `/api/outreach`
  dziś tylko symuluje odpowiedź, patrz sekcja „Prototyp" wyżej
- Płatności/finansowanie, weryfikacja dostawców, multi-waluta/multi-region
