/**
 * Extracts a subtle, dark-UI-friendly RGB triplet ("r, g, b") from cover art.
 * Falls back to a deterministic muted palette from the track seed if CORS blocks canvas reads.
 */

const FALLBACK_PALETTE: [number, number, number][] = [
  [184, 233, 134], // muted sage-lime
  [244, 143, 139], // warm dusty coral
  [125, 211, 252], // soft ice cyan
  [251, 191, 108], // warm amber
  [196, 181, 253], // muted lavender
  [94, 234, 212],  // soft seafoam
];

function hashSeed(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function fallbackAccent(seed: string): string {
  const [r, g, b] = FALLBACK_PALETTE[hashSeed(seed) % FALLBACK_PALETTE.length];
  return `${r}, ${g}, ${b}`;
}

export async function extractCoverAccent(imageUrl: string, seed: string): Promise<string> {
  if (!imageUrl) return fallbackAccent(seed);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(fallbackAccent(seed)), 1500);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(fallbackAccent(seed));
          return;
        }
        ctx.drawImage(img, 0, 0, 16, 16);
        const { data } = ctx.getImageData(0, 0, 16, 16);

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r + g + b) / 3;
          // Prefer mid-bright, moderately saturated pixels
          if (lum < 25 || lum > 235) continue;
          const w = 0.25 + sat * 2.0;
          rSum += r * w;
          gSum += g * w;
          bSum += b * w;
          weightSum += w;
        }

        if (weightSum === 0) {
          resolve(fallbackAccent(seed));
          return;
        }

        // Blend toward soft light so accent stays readable on #0a0a0a without looking neon
        let r = Math.round((rSum / weightSum) * 0.78 + 235 * 0.22);
        let g = Math.round((gSum / weightSum) * 0.78 + 235 * 0.22);
        let b = Math.round((bSum / weightSum) * 0.78 + 235 * 0.22);
        resolve(`${r}, ${g}, ${b}`);
      } catch {
        resolve(fallbackAccent(seed));
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(fallbackAccent(seed));
    };

    img.src = imageUrl;
  });
}
