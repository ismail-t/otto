'use client';

import { useState } from 'react';

/** The reporter's screenshot, with a plain message if the file can't be loaded. */
export function Screenshot({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <p className="text-muted">
        Couldn&rsquo;t load the screenshot. The file may have been removed.
      </p>
    );
  }
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block">
      {/* biome-ignore lint/performance/noImgElement: a short-lived signed URL, not an optimisable asset. */}
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        className="max-h-[480px] w-full rounded-lg border border-line object-contain object-top"
      />
    </a>
  );
}
