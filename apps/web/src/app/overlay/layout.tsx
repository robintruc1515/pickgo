import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'PickGo Live Scoreboard Overlay',
  robots: {
    index: false,
    follow: false,
  },
};

export default function OverlayLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
            html, body {
              background: transparent !important;
              background-color: transparent !important;
              background-image: none !important;
              margin: 0 !important;
              padding: 0 !important;
              overflow: hidden !important;
              min-height: 100vh;
              width: 100vw;
            }
          `,
        }}
      />
      <div
        data-overlay-canvas="transparent"
        className="fixed inset-0 w-screen h-screen bg-transparent overflow-hidden pointer-events-none select-none"
      >
        {children}
      </div>
    </>
  );
}
