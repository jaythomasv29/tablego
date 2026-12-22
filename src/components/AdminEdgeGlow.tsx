/**
 * Ambient Apple Intelligence–style edge glow for the staff console.
 * Purely decorative: fixed, click-through and hidden from assistive tech.
 * Two layers share one rotating palette — a soft bloom and a thin defined rim.
 */
export default function AdminEdgeGlow({ appearance }: { appearance: 'dark' | 'light' }) {
  return (
    <div className="admin-edge-glow" data-appearance={appearance} aria-hidden="true">
      <div className="admin-edge-glow__layer admin-edge-glow__bloom"><div className="admin-edge-glow__spin" /></div>
      <div className="admin-edge-glow__layer admin-edge-glow__rim"><div className="admin-edge-glow__spin" /></div>
    </div>
  );
}
