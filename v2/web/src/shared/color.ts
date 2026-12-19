/**
 * Extracts a restrained, dark-UI-harmonized RGB triplet ("r, g, b") from cover art
 * for ambient background halos only (UI controls stay anchored to Kepo's 60-30-10 Amber palette).
 */

const HARMONIZED_FALLBACKS: [number, number, number][] = [
  [245, 158, 11], // Warm Amber (Kepo signature)
  [217, 119, 6],  // Deep Ochre
  [16, 185, 129], // Signal Emerald
  [225, 29, 72],  // Deep Crimson
  [59, 130, 246], // Cobalt
];

function hashSeed(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function fallbackAccent(seed: string): string {
  const [r, g, b] = HARMONIZED_FALLBACKS[hashSeed(seed) % HARMONIZED_FALLBACKS.length];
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
          if (lum < 30 || lum > 225) continue;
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

        const r = Math.round((rSum / weightSum) * 0.8 + 245 * 0.2);
        const g = Math.round((gSum / weightSum) * 0.8 + 158 * 0.2);
        const b = Math.round((bSum / weightSum) * 0.8 + 11 * 0.2);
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
