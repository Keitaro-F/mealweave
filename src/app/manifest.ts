import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'Fuelmetry', short_name: 'Fuelmetry', lang: 'ja',
    description: '食事と栄養の記録', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#f5f5f4', theme_color: '#f5f5f4',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
