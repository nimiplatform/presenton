'use client';

export default function RemoteAccountHeader() {
  return (
    <header className="sticky top-0 z-[70] flex min-h-[45px] flex-wrap items-center justify-between gap-3 border-b border-[#EDEEEF] bg-white px-4 py-1.5 text-[#191919]">
      <span className="font-semibold">Presenton</span>
      <div className="flex flex-wrap items-center gap-2">
        <nimi-model-pill slot-id="main" />
        <nimi-model-pill slot-id="image" />
        <nimi-model-pill slot-id="embed" />
        <nimi-status-pill variant="pill" align="end" />
      </div>
    </header>
  );
}
