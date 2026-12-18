import { AlertCircle, Music2, RefreshCw } from 'lucide-react';

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-4 rounded-2xl bg-white/[0.02] border border-white/[0.06]">
      <Music2 className="w-8 h-8 text-brand-muted mb-3" />
      <p className="font-semibold text-sm text-brand-primary">{title}</p>
      {description && <p className="text-xs text-brand-muted mt-1 max-w-sm">{description}</p>}
      {actionLabel && onAction && (
        <button
          onClick={onAction}
          className="mt-4 px-4 py-2 rounded-full bg-white text-black text-xs font-bold hover:bg-white/90 transition-colors"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  message = 'Something went wrong while loading this section.',
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl bg-red-500/[0.06] border border-red-500/20">
      <AlertCircle className="w-7 h-7 text-red-400 mb-2" />
      <p className="text-sm font-semibold text-red-200">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="mt-3 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function ShelfSkeleton({ count = 6, round = false }: { count?: number; round?: boolean }) {
  return (
    <div className="flex gap-4 overflow-hidden">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="w-36 md:w-44 shrink-0 animate-pulse">
          <div className={`aspect-square bg-white/[0.06] ${round ? 'rounded-full' : 'rounded-xl'} mb-2.5`} />
          <div className="h-3.5 w-3/4 bg-white/[0.06] rounded mb-1.5" />
          <div className="h-3 w-1/2 bg-white/[0.04] rounded" />
        </div>
      ))}
    </div>
  );
}
