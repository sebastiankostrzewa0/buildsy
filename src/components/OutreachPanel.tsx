"use client";

import { useState } from "react";

type Stage = "idle" | "drafting" | "waiting" | "done" | "error";

export default function OutreachPanel({
  materialId,
  quantity,
  location,
  deadlineDescription,
  queryId,
  onOfferCreated,
}: {
  materialId: number;
  quantity: number | null;
  location: string | null;
  deadlineDescription: string | null;
  queryId: number | null;
  onOfferCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [stage, setStage] = useState<Stage>("idle");
  const [draft, setDraft] = useState<{ subject: string; body: string } | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isBusy = stage === "drafting" || stage === "waiting";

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
          query_id: queryId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Błąd agenta.");

      setDraft(data.draft);
      // Krótkie opóźnienie, żeby było widać kolejność kroków agenta
      // (szkic -> oczekiwanie -> odpowiedź), nie tylko błysk wyniku.
      await new Promise((r) => setTimeout(r, 500));
      setStage("waiting");
      await new Promise((r) => setTimeout(r, 900));

      setReply(data.simulated_reply);
      setStage("done");
      setName("");
      setContact("");
      onOfferCreated();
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
        <div className="mt-3">
          <p className="text-xs text-navy/60 mb-3">
            Prototyp: agent szkicuje zapytanie przez AI i{" "}
            <strong>symuluje</strong> odpowiedź dostawcy (nie wysyła
            prawdziwego e-maila) — tak powstaje nowa, porównywalna oferta.
          </p>

          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nazwa hurtowni"
              disabled={isBusy}
              className="flex-1 px-3 py-2 rounded-sm border border-navy/20 bg-white text-navy text-sm"
            />
            <input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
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

          {error && <p className="text-red-700 text-sm mt-3">{error}</p>}

          {stage === "drafting" && (
            <p className="text-sm text-navy/60 mt-3 font-mono-data">
              Agent pisze zapytanie ofertowe…
            </p>
          )}

          {draft && (
            <div className="mt-3 border border-navy/15 rounded-sm p-3 bg-white/60">
              <p className="text-xs uppercase text-navy/50 font-mono-data mb-1">
                Szkic zapytania (agent → dostawca)
              </p>
              <p className="text-sm font-semibold">{draft.subject}</p>
              <p className="text-sm whitespace-pre-line text-navy/80 mt-1">{draft.body}</p>
            </div>
          )}

          {stage === "waiting" && (
            <p className="text-sm text-navy/60 mt-3 font-mono-data">
              Agent czeka na odpowiedź dostawcy…
            </p>
          )}

          {reply && (
            <div className="mt-3 border border-signal/40 rounded-sm p-3 bg-signal/5">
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
