'use client';

import { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

export interface SmartImageProps {
  src?: string | null;
  thumbnailSrc?: string | null;
  fullSrc?: string | null;
  alt?: string;
  /** Only set true for above-the-fold Hero/Cover or first Feed post */
  priority?: boolean;
  /** Prefer full-resolution source (e.g. Lightbox / Story Viewer) */
  useFull?: boolean;
  /** Lock aspect ratio (e.g. "16/9", "1/1", "4/3", "9/16") to eliminate CLS */
  aspectRatio?: string;
  className?: string;
  imgClassName?: string;
  fallbackText?: string;
  onClick?: () => void;
  onImageLoad?: (dims: { naturalWidth: number; naturalHeight: number }) => void;
}

export function SmartImage({
  src,
  thumbnailSrc,
  fullSrc,
  alt = '',
  priority = false,
  useFull = false,
  aspectRatio,
  className,
  imgClassName,
  fallbackText,
  onClick,
  onImageLoad,
}: SmartImageProps) {
  const resolvedSrc = resolveMediaUrl(src);
  const resolvedThumb = resolveMediaUrl(thumbnailSrc);
  const resolvedFull = resolveMediaUrl(fullSrc);

  const primarySrc = useFull
    ? resolvedFull || resolvedSrc || resolvedThumb || null
    : resolvedThumb || resolvedSrc || resolvedFull || null;
  const secondarySrc = useFull
    ? resolvedThumb || resolvedSrc || null
    : resolvedFull && resolvedFull !== primarySrc
      ? resolvedFull
      : null;

  const imgRef = useRef<HTMLImageElement>(null);
  const onImageLoadRef = useRef(onImageLoad);
  onImageLoadRef.current = onImageLoad;
  const [loaded, setLoaded] = useState(false);
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [failedAll, setFailedAll] = useState(false);

  const activeSrc = !failedPrimary ? primarySrc : secondarySrc;

  useEffect(() => {
    setFailedPrimary(false);
    setFailedAll(false);
    setLoaded(false);
  }, [primarySrc, secondarySrc]);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
      onImageLoadRef.current?.({
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      });
    }
  }, [activeSrc]);

  if (!activeSrc || failedAll) {
    return (
      <div
        style={aspectRatio ? { aspectRatio } : undefined}
        onClick={onClick}
        className={cn(
          'relative overflow-hidden bg-slate-100 text-slate-400 flex items-center justify-center',
          className,
        )}
      >
        {fallbackText ? (
          <span className="text-sm font-bold text-[#0F3D2E]">{fallbackText}</span>
        ) : (
          <ImageOff className="w-5 h-5 opacity-60" aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <div
      style={aspectRatio ? { aspectRatio } : undefined}
      onClick={onClick}
      className={cn('relative overflow-hidden bg-slate-100', className)}
    >
      {!loaded && (
        <div
          className="absolute inset-0 animate-pulse bg-slate-100"
          aria-hidden="true"
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={activeSrc}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        onLoad={(e) => {
          setLoaded(true);
          const el = e.currentTarget;
          if (el.naturalWidth > 0 && el.naturalHeight > 0) {
            onImageLoadRef.current?.({
              naturalWidth: el.naturalWidth,
              naturalHeight: el.naturalHeight,
            });
          }
        }}
        onError={() => {
          if (!failedPrimary && secondarySrc) {
            setFailedPrimary(true);
          } else {
            setFailedAll(true);
          }
        }}
        className={cn(
          'w-full h-full object-cover transition-opacity duration-200',
          loaded ? 'opacity-100' : 'opacity-0',
          imgClassName,
        )}
      />
    </div>
  );
}
