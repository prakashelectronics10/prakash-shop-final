import { useEffect, useMemo, useRef, useState } from "react";
import { FALLBACK_IMAGE, getOptimizedImageUrl, getOriginalImageUrl, getResponsiveImageSources } from "../../utils/media";

function ResponsiveImage({
  src,
  alt,
  width,
  height,
  maxWidth,
  aspectRatio,
  quality,
  sizes = "100vw",
  autoSizes = false,
  loading = "lazy",
  decoding = "async",
  fetchPriority,
  className,
  srcSet,
  fallbackSrc = FALLBACK_IMAGE,
  onLoad,
  onError,
  ...props
}) {
  const [retrySrc, setRetrySrc] = useState(null);
  const [status, setStatus] = useState("loading");
  const imageRef = useRef(null);
  const imageWidth = Number(maxWidth || width) || 960;
  const { optimizedSrc, sources } = useMemo(() => {
    const options = { width: imageWidth, aspectRatio, quality };
    return {
      optimizedSrc: getOptimizedImageUrl(src, options),
      sources: getResponsiveImageSources(src, options),
    };
  }, [src, imageWidth, aspectRatio, quality]);
  const imageSrc = retrySrc || optimizedSrc;
  const imageLoading = fetchPriority === "high" ? "eager" : loading;
  const sourceSizes = autoSizes && imageLoading === "lazy" ? `auto, ${sizes}` : sizes;

  useEffect(() => {
    if (imageRef.current?.complete && imageRef.current.naturalWidth > 0) setStatus("loaded");
  }, [imageSrc]);

  function handleError(event) {
    const original = getOriginalImageUrl(src);
    const fallback = props["data-fallback-src"] || fallbackSrc;
    if (!retrySrc && original && (sources || srcSet || original !== imageSrc)) {
      setStatus("loading");
      setRetrySrc(original);
    } else if (fallback && fallback !== imageSrc) {
      setStatus("loading");
      setRetrySrc(fallback);
    } else {
      setStatus("failed");
      onError?.(event);
    }
  }

  const image = (
    <img
      {...props}
      key={imageSrc}
      ref={imageRef}
      data-media-managed="true"
      data-optimized-image="true"
      srcSet={retrySrc ? undefined : srcSet}
      sizes={srcSet && !retrySrc ? sourceSizes : undefined}
      src={imageSrc}
      alt={alt || ""}
      width={width}
      height={height}
      loading={imageLoading}
      decoding={decoding}
      fetchpriority={fetchPriority}
      className={[className, `optimized-image--${status}`].filter(Boolean).join(" ")}
      onLoad={(event) => {
        setStatus("loaded");
        onLoad?.(event);
      }}
      onError={handleError}
    />
  );

  if (!sources || (!sources.avif && !sources.webp)) return image;

  return (
    <picture>
      {!retrySrc && sources.avif ? <source type="image/avif" sizes={sourceSizes} srcSet={sources.avif} /> : null}
      {!retrySrc && sources.webp ? <source type="image/webp" sizes={sourceSizes} srcSet={sources.webp} /> : null}
      {image}
    </picture>
  );
}

export function OptimizedImage(props) {
  if (!String(props.src || "").trim()) return null;
  return <ResponsiveImage key={props.src} {...props} />;
}
