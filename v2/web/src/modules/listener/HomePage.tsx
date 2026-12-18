import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../../shared/api';
import { MediaCard } from '../../shared/components/MediaCard';
import { EmptyState, ErrorState, ShelfSkeleton } from '../../shared/components/StateViews';
import { TrackRow } from '../../shared/components/TrackRow';
import type { HomeFeed } from '../../shared/types';
import { usePlayer } from '../player/PlayerContext';

export function HomePage() {
  const navigate = useNavigate();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['home'],
    queryFn: () => apiRequest<HomeFeed>('/v2/catalog/home'),
  });

  if (isError) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-3xl font-black tracking-tight">Discover</h1>
        <ErrorState message="Couldn't load your home feed." onRetry={() => refetch()} />
      </div>
    );
  }

  return (
    <div className="space-y-10 pb-28">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight">Discover</h1>
          <p className="text-xs md:text-sm text-brand-muted mt-1">
            Curated from JioSaavn with Kepo Originals alongside.
          </p>
        </div>
      </header>

      {/* Featured Artists — always populated even before the user follows anyone */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight">Artists</h2>
        {isLoading ? (
          <ShelfSkeleton round />
        ) : data?.featured_artists.length ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {data.featured_artists.map((artist) => (
              <MediaCard
                key={artist.id}
                title={artist.name}
                subtitle="Artist"
                image={artist.image}
                round
                onClick={() => navigate(`/artist/${artist.id}`)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No artists available right now" description="Try searching for your favorite artists." />
        )}
      </section>

      {/* Featured Playlists — 0-song stubs stripped on backend, >=5 ranked first */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight">Featured Playlists</h2>
        {isLoading ? (
          <ShelfSkeleton />
        ) : data?.featured_playlists.length ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {data.featured_playlists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={pl.song_count ? `${pl.song_count} tracks` : 'Playlist'}
                image={pl.cover_url}
                onClick={() => navigate(`/playlist/${pl.id}`)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No playlists loaded" description="Check back shortly or search for playlists." />
        )}
      </section>

      {/* Trending Tracks */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight">Trending Now</h2>
        {isLoading ? (
          <div className="space-y-2 animate-pulse">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-14 rounded-xl bg-white/[0.04]" />
            ))}
          </div>
        ) : data?.trending_tracks.length ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-1">
            {data.trending_tracks.slice(0, 10).map((track, idx) => (
              <TrackRow
                key={`${track.source}:${track.id}`}
                track={track}
                index={idx}
                isActive={currentTrack?.id === track.id && currentTrack?.source === track.source}
                isPlaying={isPlaying}
                isLiked={likedIds.has(`${track.source}:${track.id}`)}
                onPlay={() => playTrack(track, data.trending_tracks)}
                onToggleLike={() => toggleLike(track)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No trending tracks right now" />
        )}
      </section>

      {/* New Releases */}
      {(!isLoading && data?.new_releases.length ? true : isLoading) && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">New Releases</h2>
          {isLoading ? (
            <ShelfSkeleton />
          ) : (
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
              {data!.new_releases.map((album) => (
                <MediaCard
                  key={album.id}
                  title={album.title}
                  subtitle={album.artist_name || album.year || 'Album'}
                  image={album.cover_url}
                  onClick={() => navigate(`/album/${album.id}`)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Personalized Mixes */}
      {data?.mixes.map((mix) => (
        <section key={mix.key} className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">{mix.title}</h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {mix.tracks.map((track) => (
              <MediaCard
                key={track.id}
                title={track.title}
                subtitle={track.artist_name}
                image={track.cover_url}
                onClick={() => playTrack(track, mix.tracks)}
              />
            ))}
          </div>
        </section>
      ))}

      {/* Wave Originals — local artist uploads shown only when non-empty */}
      {Boolean(data?.wave_originals.length) && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">Kepo Originals</h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {data!.wave_originals.map((track) => (
              <MediaCard
                key={track.id}
                title={track.title}
                subtitle={track.artist_name}
                image={track.cover_url}
                onClick={() => playTrack(track, data!.wave_originals)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
