import type { Metadata, Viewport } from 'next';
import './globals.css';
import './support.css';

export const metadata: Metadata = {
  title: 'Fuelmetry',
  description: '食事の記録と、根拠がわかる栄養管理。',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f5f5f4' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ja"><body>{children}</body></html>;
}
