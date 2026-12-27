import { useEffect, useState } from "react";
import { lerReais } from "../lib/lapis-lucro.mjs";

const escrever = v => (typeof v === "number" ? v.toFixed(2).replace(".", ",") : "");
/** Campo de dinheiro: aceita "29,90"; grava ao sair do campo ou com Enter. Vazio = null. */
export default function CampoReais({ valor, onMudar, rotulo, dica = "0,00", style }) {
  const [t, setT] = useState(() => escrever(valor));
  useEffect(() => setT(escrever(valor)), [valor]);
  const gravar = () => {
    const v = lerReais(t);
    if (v === null && t.trim()) { setT(escrever(valor)); return; }
    setT(escrever(v));
    if (v !== (valor ?? null)) onMudar(v);
  };
  return <input aria-label={rotulo} inputMode="decimal" value={t} placeholder={dica} onChange={e => setT(e.target.value)} onBlur={gravar} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); gravar(); } }}
    style={{ width: 90, padding: "6px 8px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, textAlign: "right", ...style }} />;
}
