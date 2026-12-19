export function EqualizerBars({ playing = true }: { playing?: boolean }) {
  return (
    <span className="inline-flex items-end gap-[2px] h-3.5 w-3.5 justify-center" aria-hidden="true">
      <span
        className={`w-[2.5px] h-full rounded-full ${playing ? 'eq-bar' : 'scale-y-50'}`}
        style={{ backgroundColor: 'rgb(var(--kepo-accent))', animationDelay: '0ms' }}
      />
      <span
        className={`w-[2.5px] h-full rounded-full ${playing ? 'eq-bar' : 'scale-y-75'}`}
        style={{ backgroundColor: 'rgb(var(--kepo-accent))', animationDelay: '180ms' }}
      />
      <span
        className={`w-[2.5px] h-full rounded-full ${playing ? 'eq-bar' : 'scale-y-40'}`}
        style={{ backgroundColor: 'rgb(var(--kepo-accent))', animationDelay: '340ms' }}
      />
    </span>
  );
}
