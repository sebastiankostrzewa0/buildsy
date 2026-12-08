import { db } from "@/lib/db";

// Zestawienie zmienia się przy każdej wysyłce/odpowiedzi — renderuj na żądanie.
export const dynamic = "force-dynamic";

function formatDate(date: Date | null) {
  if (!date) return "—";
  return date.toLocaleString("pl-PL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const STATUS_LABEL: Record<string, string> = {
  drafted: "szkic",
  sent: "wysłano, czekamy",
  simulated: "symulacja",
  replied: "odpowiedziało",
  failed: "błąd",
};

const STATUS_STYLE: Record<string, string> = {
  drafted: "bg-concrete-dark/40 text-navy/60 border-navy/20",
  sent: "bg-[rgba(79,176,255,.15)] text-[#4fb0ff] border-[rgba(79,176,255,.4)]",
  simulated: "bg-signal/20 text-signal border-signal/40",
  replied: "bg-[rgba(57,214,176,.18)] text-[#1f8f6f] border-[rgba(31,143,111,.4)]",
  failed: "bg-red-500/10 text-red-700 border-red-500/30",
};

export default async function AgentActivityPage() {
  const messages = await db.outreachMessage.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      material: true,
      supplier: true,
      query: true,
    },
  });

  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold mb-1">
        Zestawienie agenta
      </h1>
      <p className="text-concrete/60 mb-8">
        Każde zapytanie wysłane przez agenta do dostawcy — kiedy, do kogo, w
        jakim jest stanie ({messages.length}).
      </p>

      {messages.length === 0 ? (
        <p className="text-concrete/50 py-12 text-center">
          Agent nie wysłał jeszcze żadnych zapytań. Wyszukaj materiał i użyj
          panelu „Poproś agenta o nowego dostawcę".
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-concrete/50 uppercase text-xs font-heading border-b border-concrete/15">
                <th className="py-2 pr-4">Hurtownia</th>
                <th className="py-2 pr-4">Materiał</th>
                <th className="py-2 pr-4">Kontakt</th>
                <th className="py-2 pr-4">Wysłano</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Odpowiedziano</th>
              </tr>
            </thead>
            <tbody>
              {messages.map((m) => (
                <tr key={m.id} className="border-b border-concrete/10 hover:bg-white/5">
                  <td className="py-3 pr-4">
                    {m.candidateName}
                    {m.supplier && (
                      <span className="text-concrete/40"> · {m.supplier.city}</span>
                    )}
                  </td>
                  <td className="py-3 pr-4">{m.material.name}</td>
                  <td className="py-3 pr-4 font-mono-data text-concrete/70">
                    {m.candidateContact}
                  </td>
                  <td className="py-3 pr-4 font-mono-data text-concrete/60">
                    {formatDate(m.sentAt ?? m.createdAt)}
                  </td>
                  <td className="py-3 pr-4">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-xs border ${
                        STATUS_STYLE[m.status] ?? STATUS_STYLE.drafted
                      }`}
                    >
                      {STATUS_LABEL[m.status] ?? m.status}
                    </span>
                  </td>
                  <td className="py-3 pr-4 font-mono-data text-concrete/60">
                    {formatDate(m.repliedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
