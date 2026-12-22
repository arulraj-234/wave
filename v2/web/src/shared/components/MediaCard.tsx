import { Play } from 'lucide-react';
import { useState } from 'react';

export function MediaCard({
  title,
  subtitle,
  image,
  round = false,
  onClick,
}: {
  title: string;
  subtitle?: string;
  image?: string;
  round?: boolean;
  onClick: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const initial = (title || 'K').trim().slice(0, 1).toUpperCase();

  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-36 md:w-44 shrink-0 text-left p-2.5 rounded-2xl bg-brand-surface/75 hover:bg-white/[0.08] border border-white/[0.04] hover:border-white/[0.1] transition-all duration-200 cursor-pointer"
    >
      <div
        className={`relative aspect-square overflow-hidden bg-gradient-to-br from-white/[0.09] via-white/[0.04] to-black/60 mb-2.5 flex items-center justify-center ring-1 ring-white/[0.06] shadow-lg ${
          round ? 'rounded-full' : 'rounded-xl'
        }`}
      >
        {image && !failed ? (
          <img
            src={image}
            alt={title}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className={`w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ${
              round ? 'object-top' : 'object-center'
            }`}
          />
        ) : (
          <span className="text-3xl font-black text-white/35 select-none">{initial}</span>
        )}
        {!round && (
          <span
            style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
            className="absolute bottom-2 right-2 w-10 h-10 rounded-full text-black flex items-center justify-center opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 shadow-xl"
          >
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </span>
        )}
      </div>
      <div className="text-xs md:text-sm font-semibold truncate text-brand-primary">{title}</div>
      {subtitle && <div className="text-[11px] text-brand-muted truncate mt-0.5">{subtitle}</div>}
    </button>
  );
}
