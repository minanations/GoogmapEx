import { getSlippyTileUrl } from './clientGeoApi';

export function loadRasterImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

async function compositeAtTileZoom(
  lat: number,
  lng: number,
  zoom: number,
  oz: number,
  source: 'esri' | 'osm',
  outSize: number,
): Promise<HTMLCanvasElement | null> {
  const worldTiles = Math.pow(2, oz);
  const cxFloat = ((lng + 180) / 360) * worldTiles;
  const latRad = (lat * Math.PI) / 180;
  const cyFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
    worldTiles;

  const spanTiles = (640 / 256) * Math.pow(2, oz - zoom);
  const leftF = cxFloat - spanTiles * 0.5;
  const topF = cyFloat - spanTiles * 0.5;
  const minTx = Math.floor(leftF);
  const maxTx = Math.floor(cxFloat + spanTiles * 0.5);
  const minTy = Math.floor(topF);
  const maxTy = Math.floor(cyFloat + spanTiles * 0.5);

  const coords: Array<{ rawTx: number; tx: number; ty: number }> = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    if (ty < 0 || ty >= worldTiles) continue;
    for (let tx = minTx; tx <= maxTx; tx++) {
      const wrappedTx = ((tx % worldTiles) + worldTiles) % worldTiles;
      coords.push({ rawTx: tx, tx: wrappedTx, ty });
    }
  }

  if (coords.length === 0) return null;

  const images = await Promise.all(
    coords.map(async ({ rawTx, tx, ty }) => {
      try {
        const primaryUrl = getSlippyTileUrl(source, oz, tx, ty);
        let img: HTMLImageElement;
        try {
          img = await loadRasterImage(primaryUrl);
        } catch {
          const directUrl =
            source === 'esri'
              ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${oz}/${ty}/${tx}`
              : `https://tile.openstreetmap.org/${oz}/${tx}/${ty}.png`;
          if (primaryUrl === directUrl) return null;
          img = await loadRasterImage(directUrl);
        }
        if (img.naturalWidth < 16 || img.naturalHeight < 16) return null;
        return { rawTx, ty, img };
      } catch {
        return null;
      }
    }),
  );

  const valid = images.filter(
    (entry): entry is { rawTx: number; ty: number; img: HTMLImageElement } =>
      entry !== null,
  );
  if (valid.length === 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const tileDrawSize = outSize / spanTiles;
  for (const item of valid) {
    const dx = ((item.rawTx - leftF) / spanTiles) * outSize;
    const dy = ((item.ty - topF) / spanTiles) * outSize;
    ctx.drawImage(item.img, dx, dy, tileDrawSize + 0.75, tileDrawSize + 0.75);
  }

  return canvas;
}

/**
 * Composites real Mercator raster tiles (ESRI World Imagery or OSM Street Tiles)
 * onto an offscreen canvas aligned 1:1 to Google Maps' 640px tile footprint at (lat, lng, zoom).
 * Attempts z=20 first when zoom >= 20, falling back cleanly to z=19 if z=20 is unavailable.
 */
export async function fetchMercatorCompositeCanvas(
  lat: number,
  lng: number,
  zoom: number,
  source: 'esri' | 'osm',
  outSize = 256,
): Promise<HTMLCanvasElement | null> {
  const desiredOz = Math.min(20, Math.max(12, Math.round(zoom)));
  if (desiredOz === 20) {
    const hiRes = await compositeAtTileZoom(lat, lng, zoom, 20, source, outSize);
    if (hiRes) return hiRes;
  }
  return compositeAtTileZoom(lat, lng, zoom, Math.min(19, desiredOz), source, outSize);
}
