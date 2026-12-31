import { useEffect, useRef, useState } from "react";

const ZOOMS = [50, 75, 100, 150, 200, 300];

/** Prévia em tamanho grande. Fecha no botão, no Esc ou clicando fora. */
export default function PreviaAmpliada({ titulo, onFechar, inicial = 2, children }) {
  const ref = useRef(null), [zoom, setZoom] = useState(inicial);
  useEffect(() => { const d = ref.current; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="ld-zoom" aria-label={`Prévia ampliada de ${titulo}`} onClose={onFechar} onClick={e => { if (e.target === ref.current) ref.current.close(); }}>
      <div>
        <header>
          <h3>{titulo}</h3>
          <button className="bs" disabled={!zoom} onClick={() => setZoom(z => z - 1)} aria-label="Diminuir">−</button>
          <output>{ZOOMS[zoom]}%</output>
          <button className="bs" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(z => z + 1)} aria-label="Aumentar">+</button>
          <button className="bs" autoFocus onClick={() => ref.current.close()}>Fechar</button>
        </header>
        <section><div style={{ width: `${ZOOMS[zoom]}%`, margin: "0 auto" }}>{children}</div></section>
      </div>
    </dialog>
  );
}
