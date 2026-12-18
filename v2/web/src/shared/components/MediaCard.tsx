import { Music, Play } from 'lucide-react';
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

  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-36 md:w-44 shrink-0 text-left p-2.5 rounded-2xl bg-brand-surface/80 hover:bg-white/[0.06] border border-transparent hover:border-white/[0.07] transition-colors cursor-pointer"
    >
      <div
        className={`relative aspect-square overflow-hidden bg-white/[0.04] mb-2.5 flex items-center justify-center ${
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
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <Music className="w-8 h-8 text-brand-muted" />
        )}
        {!round && (
          <span className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-white text-black flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all shadow-lg">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </span>
        )}
      </div>
      <div className="text-xs md:text-sm font-semibold truncate text-brand-primary">{title}</div>
      {subtitle && <div className="text-[11px] text-brand-muted truncate mt-0.5">{subtitle}</div>}
    </button>
  );
}
