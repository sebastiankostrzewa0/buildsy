"use client";

import { useState } from "react";

type Stage = "idle" | "drafting" | "waiting" | "sent_awaiting" | "done" | "error";
type DiscoverStage = "idle" | "searching" | "done" | "error";

interface DiscoveredSupplier {
  name: string;
  city: string | null;
  phone: string | null;
  website: string | null;
  sourceUrl: string | null;
  supplierId: number;
}

export default function OutreachPanel({
  materialId,
  materialName,
  quantity,
  location,
  deadlineDescription,
  queryId,
  onOfferCreated,
}: {
  materialId: number;
  materialName: string;
  quantity: number | null;
  location: string | null;
  deadlineDescription: string | null;
  queryId: number | null;
  onOfferCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [selectedSupplierId, setSelectedSupplierId] = useState<number | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [draft, setDraft] = useState<{ subject: string; body: string } | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [discoverLocation, setDiscoverLocation] = useState(location ?? "");
  const [discoverStage, setDiscoverStage] = useState<DiscoverStage>("idle");
  const [discovered, setDiscovered] = useState<DiscoveredSupplier[]>([]);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const isBusy = stage === "drafting" || stage === "waiting";

  async function handleDiscover() {
    if (!discoverLocation.trim() || discoverStage === "searching") return;
    setDiscoverStage("searching");
    setDiscoverError(null);
    setDiscovered([]);

    try {
      const res = await fetch("/api/discover-suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          material_name: materialName,
          location: discoverLocation.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Błąd wyszukiwania.");

      setDiscovered(data.suppliers ?? []);
      setDiscoverError(data.error ?? null);
      setDiscoverStage("done");
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : "Nie udało się wyszukać dostawców.");
      setDiscoverStage("error");
    }
  }

  function useDiscovered(candidate: DiscoveredSupplier) {
    setName(candidate.name);
    setContact(candidate.phone || candidate.website || "");
    setSelectedSupplierId(candidate.supplierId);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !contact.trim() || isBusy) return;

    setError(null);
    setDraft(null);
    setReply(null);
    setStage("drafting");

    try {
      const res = await fetch("/api/outreach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          material_id: materialId,
          quantity,
          location,
          deadline_description: deadlineDescription,
          candidate_name: name.trim(),
          candidate_contact: contact.trim(),
          supplier_id: selectedSupplierId,
          query_id: queryId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Błąd agenta.");

      setDraft(data.draft);
      // Krótkie opóźnienie, żeby było widać kolejność kroków agenta
      // (szkic -> oczekiwanie -> wynik), nie tylko błysk wyniku.
      await new Promise((r) => setTimeout(r, 500));

      if (data.mode === "sent") {
        // Realna wysyłka — nie ma jeszcze żadnej odpowiedzi, bo to prawdziwy
        // e-mail do prawdziwego dostawcy. Zobacz /agent (zestawienie).
        setStage("sent_awaiting");
      } else {
        setStage("waiting");
        await new Promise((r) => setTimeout(r, 900));
        setReply(data.simulated_reply);
        setStage("done");
        onOfferCreated();
      }

      setName("");
      setContact("");
      setSelectedSupplierId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nie udało się wysłać zapytania.");
      setStage("error");
    }
  }

  return (
    <div className="card-concrete rounded-sm p-4 mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between font-heading font-bold text-base"
      >
        <span>Nie widzisz dobrej oferty? Poproś agenta o nowego dostawcę</span>
        <span className="text-navy/50">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-4">
          {/* --- Mapowanie dostawców przez web search --- */}
          <div className="border border-navy/15 rounded-sm p-3 bg-white/40">
            <p className="text-xs uppercase text-navy/50 font-mono-data mb-2">
              1. Mapuj hurtownie w pobliżu (wyszukiwanie w sieci)
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={discoverLocation}
                onChange={(e) => setDiscoverLocation(e.target.value)}
                placeholder="Miasto / okolica"
                disabled={discoverStage === "searching"}
                className="flex-1 px-3 py-2 rounded-sm border border-navy/20 bg-white text-navy text-sm"
              />
              <button
                type="button"
                onClick={handleDiscover}
                disabled={discoverStage === "searching" || !discoverLocation.trim()}
                className="btn-signal px-4 py-2 rounded-sm text-sm whitespace-nowrap"
              >
                {discoverStage === "searching" ? "Szukam w sieci…" : "Mapuj hurtownie"}
              </button>
            </div>
            <p className="text-[11px] text-navy/50 mt-2">
              Realne wyszukiwanie w sieci przez Claude (wymaga web search
              włączonego dla klucza Anthropic) — zweryfikuj wyniki przed
              wysłaniem zapytania. Znalezieni dostawcy zapisują się trwale do
              bazy (zakładka „Agent").
            </p>

            {discoverError && (
              <p className="text-xs text-navy/60 mt-2">{discoverError}</p>
            )}

            {discovered.length > 0 && (
              <ul className="mt-3 space-y-2">
                {discovered.map((c) => (
                  <li
                    key={c.supplierId}
                    className="flex items-center justify-between gap-2 text-sm border border-navy/10 rounded-sm px-3 py-2 bg-white"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{c.name}</p>
                      <p className="text-xs text-navy/60 truncate">
                        {[c.city, c.phone, c.website].filter(Boolean).join(" · ") || "brak szczegółów"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => useDiscovered(c)}
                      className="text-xs border border-navy/20 rounded-sm px-2 py-1 whitespace-nowrap hover:border-signal"
                    >
                      Użyj
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* --- Wysyłka zapytania (ręcznie lub wypełnione z mapowania) --- */}
          <div>
            <p className="text-xs uppercase text-navy/50 font-mono-data mb-2">
              2. Wyślij zapytanie
            </p>
            <p className="text-xs text-navy/60 mb-3">
              Jeśli kontakt to e-mail i agent ma skonfigurowaną realną wysyłkę
              — wyśle prawdziwe zapytanie i poczeka na prawdziwą odpowiedź
              (zobacz zakładkę „Agent"). W przeciwnym razie{" "}
              <strong>symuluje</strong> odpowiedź, żeby od razu było widać
              mechanizm.
            </p>

            <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setSelectedSupplierId(null);
                }}
                placeholder="Nazwa hurtowni"
                disabled={isBusy}
                className="flex-1 px-3 py-2 rounded-sm border border-navy/20 bg-white text-navy text-sm"
              />
              <input
                value={contact}
                onChange={(e) => {
                  setContact(e.target.value);
                  setSelectedSupplierId(null);
                }}
                placeholder="E-mail lub telefon"
                disabled={isBusy}
                className="flex-1 px-3 py-2 rounded-sm border border-navy/20 bg-white text-navy text-sm"
              />
              <button
                type="submit"
                disabled={isBusy || !name.trim() || !contact.trim()}
                className="btn-signal px-4 py-2 rounded-sm text-sm whitespace-nowrap"
              >
                {isBusy ? "Agent pracuje…" : "Wyślij zapytanie"}
              </button>
            </form>
          </div>

          {error && <p className="text-red-700 text-sm">{error}</p>}

          {stage === "drafting" && (
            <p className="text-sm text-navy/60 font-mono-data">
              Agent pisze zapytanie ofertowe…
            </p>
          )}

          {draft && (
            <div className="border border-navy/15 rounded-sm p-3 bg-white/60">
              <p className="text-xs uppercase text-navy/50 font-mono-data mb-1">
                Szkic zapytania (agent → dostawca)
              </p>
              <p className="text-sm font-semibold">{draft.subject}</p>
              <p className="text-sm whitespace-pre-line text-navy/80 mt-1">{draft.body}</p>
            </div>
          )}

          {stage === "sent_awaiting" && (
            <div
              className="border rounded-sm p-3"
              style={{
                borderColor: "rgba(79,176,255,.4)",
                backgroundColor: "rgba(79,176,255,.08)",
              }}
            >
              <p className="text-sm font-semibold" style={{ color: "#4fb0ff" }}>
                Wysłano prawdziwy e-mail do dostawcy.
              </p>
              <p className="text-xs text-navy/60 mt-1">
                To nie jest symulacja — agent czeka teraz na prawdziwą
                odpowiedź. Stan zapytania sprawdzisz w zakładce „Agent", a
                nowa oferta pojawi się tu automatycznie, gdy dostawca
                odpowie.
              </p>
            </div>
          )}

          {stage === "waiting" && (
            <p className="text-sm text-navy/60 font-mono-data">
              Agent czeka na odpowiedź dostawcy…
            </p>
          )}

          {reply && (
            <div className="border border-signal/40 rounded-sm p-3 bg-signal/5">
              <p className="text-xs uppercase text-signal font-mono-data mb-1">
                Symulowana odpowiedź dostawcy
              </p>
              <p className="text-sm whitespace-pre-line text-navy/80">{reply}</p>
              <p className="text-xs text-navy/50 mt-2">
                Nowa oferta dodana do listy powyżej.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
