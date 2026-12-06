"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  compressToTargetBytes,
  createZipBlob,
  formatBytes,
  generateSampleImageFile,
  ImageMimeType,
  loadImageFromBlob,
  mimeToExt,
  renderToBlob,
  resolveDimensions,
  TargetSizeResult,
} from "@/lib/compressor";

interface StudioItem {
  id: string;
  file: File;
  name: string;
  origSize: number;
  origWidth: number;
  origHeight: number;
  origUrl: string;
  img: HTMLImageElement;
  compressedBlob: Blob | null;
  compressedUrl: string | null;
  compWidth: number;
  compHeight: number;
  compQuality: number;
  elapsedMs: number;
  targetInfo: {
    hitTarget: boolean;
    iterations: number;
    targetBytes: number;
  } | null;
}

type SizeMode = "dimensions" | "target";
type ViewMode = "split" | "side" | "single";

const QUALITY_PRESETS = [
  { label: "Draft 30%", value: 30 },
  { label: "Web 60%", value: 60 },
  { label: "Balanced 80%", value: 80 },
  { label: "Studio 92%", value: 92 },
];

const TARGET_PRESETS = [
  { label: "50 KB", value: 50, unit: "KB" as const },
  { label: "100 KB", value: 100, unit: "KB" as const },
  { label: "150 KB", value: 150, unit: "KB" as const },
  { label: "500 KB", value: 500, unit: "KB" as const },
  { label: "1 MB", value: 1, unit: "MB" as const },
];

export default function HomePage() {
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const [items, setItems] = useState<StudioItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const [format, setFormat] = useState<ImageMimeType>("image/webp");
  const [quality, setQuality] = useState<number>(80);
  const [bgColor, setBgColor] = useState<string>("#ffffff");

  const [sizeMode, setSizeMode] = useState<SizeMode>("dimensions");
  const [widthInput, setWidthInput] = useState<string>("");
  const [heightInput, setHeightInput] = useState<string>("");
  const [scalePct, setScalePct] = useState<number>(100);
  const [lockAspect, setLockAspect] = useState<boolean>(true);
  const [preventUpscale, setPreventUpscale] = useState<boolean>(true);

  const [targetSize, setTargetSize] = useState<number>(150);
  const [targetUnit, setTargetUnit] = useState<"KB" | "MB">("KB");
  const [autoDownscale, setAutoDownscale] = useState<boolean>(true);

  const [livePreview, setLivePreview] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [checkerboard, setCheckerboard] = useState<boolean>(true);
  const [zoomPercent, setZoomPercent] = useState<number>(0);
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [peekingOriginal, setPeekingOriginal] = useState<boolean>(false);

  const [codeOpen, setCodeOpen] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [isCompressing, setIsCompressing] = useState<boolean>(false);
  const [isZipping, setIsZipping] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const splitWrapperRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef<boolean>(false);
  const runCounterRef = useRef<number>(0);

  const activeItem = activeIndex >= 0 && activeIndex < items.length ? items[activeIndex] : null;

  useEffect(() => {
    const saved = localStorage.getItem("pixelpress-theme");
    const next = saved === "light" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("pixelpress-theme", next);
  };

  useEffect(() => {
    if (!codeOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCodeOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [codeOpen]);

  const buildConfig = useCallback(
    (item: StudioItem) => {
      if (sizeMode === "target") {
        const multiplier = targetUnit === "MB" ? 1024 * 1024 : 1024;
        return {
          mode: "target" as const,
          mimeType: format,
          bgColor,
          targetBytes: Math.max(1, targetSize) * multiplier,
          autoDownscale,
        };
      }
      const dims = resolveDimensions(item.origWidth, item.origHeight, {
        width: Number(widthInput) || item.origWidth,
        height: Number(heightInput) || item.origHeight,
        lockAspect,
        preventUpscale,
      });
      return {
        mode: "dimensions" as const,
        mimeType: format,
        bgColor,
        quality: Math.min(1, Math.max(0.01, quality / 100)),
        width: dims.width,
        height: dims.height,
      };
    },
    [
      autoDownscale,
      bgColor,
      format,
      heightInput,
      lockAspect,
      preventUpscale,
      quality,
      sizeMode,
      targetSize,
      targetUnit,
      widthInput,
    ]
  );

  const runCompressionForIndex = useCallback(
    async (idx: number, currentItems: StudioItem[]) => {
      const item = currentItems[idx];
      if (!item) return;

      const myRun = ++runCounterRef.current;
      setIsCompressing(true);

      try {
        const start = performance.now();
        const cfg = buildConfig(item);
        const result =
          cfg.mode === "target"
            ? await compressToTargetBytes(item.img, {
                origWidth: item.origWidth,
                origHeight: item.origHeight,
                mimeType: cfg.mimeType,
                targetBytes: cfg.targetBytes,
                bgColor: cfg.bgColor,
                autoDownscale: cfg.autoDownscale,
              })
            : await renderToBlob(item.img, {
                width: cfg.width,
                height: cfg.height,
                mimeType: cfg.mimeType,
                quality: cfg.quality,
                bgColor: cfg.bgColor,
              });

        if (myRun !== runCounterRef.current) return;

        const nextUrl = URL.createObjectURL(result.blob);
        const elapsedMs = Math.round(performance.now() - start);
        const targetInfo: StudioItem["targetInfo"] =
          cfg.mode === "target"
            ? {
                hitTarget: (result as TargetSizeResult).hitTarget,
                iterations: (result as TargetSizeResult).iterations,
                targetBytes: cfg.targetBytes,
              }
            : null;

        setItems((prev) =>
          prev.map((it, i) => {
            if (i !== idx) return it;
            if (it.compressedUrl) URL.revokeObjectURL(it.compressedUrl);
            return {
              ...it,
              compressedBlob: result.blob,
              compressedUrl: nextUrl,
              compWidth: result.width,
              compHeight: result.height,
              compQuality: result.quality,
              elapsedMs,
              targetInfo,
            };
          })
        );
      } finally {
        if (myRun === runCounterRef.current) {
          setIsCompressing(false);
        }
      }
    },
    [buildConfig]
  );

  useEffect(() => {
    if (!activeItem || !livePreview) return;
    const timer = setTimeout(() => {
      runCompressionForIndex(activeIndex, items);
    }, 100);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeIndex,
    format,
    quality,
    bgColor,
    sizeMode,
    widthInput,
    heightInput,
    lockAspect,
    preventUpscale,
    targetSize,
    targetUnit,
    autoDownscale,
    livePreview,
  ]);

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const valid = Array.from(fileList).filter(
        (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(f.name)
      );
      if (valid.length === 0) return;

      const loadedItems: StudioItem[] = [];
      for (const file of valid) {
        const loaded = await loadImageFromBlob(file);
        loadedItems.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          name: file.name || "image.png",
          origSize: file.size,
          origWidth: loaded.width,
          origHeight: loaded.height,
          origUrl: loaded.objectUrl,
          img: loaded.img,
          compressedBlob: null,
          compressedUrl: null,
          compWidth: loaded.width,
          compHeight: loaded.height,
          compQuality: quality / 100,
          elapsedMs: 0,
          targetInfo: null,
        });
      }

      const firstNewIdx = items.length;
      const merged = [...items, ...loadedItems];
      setItems(merged);
      setActiveIndex(firstNewIdx);
      const first = loadedItems[0];
      setWidthInput(String(Math.max(1, Math.round((first.origWidth * scalePct) / 100))));
      setHeightInput(String(Math.max(1, Math.round((first.origHeight * scalePct) / 100))));
      runCompressionForIndex(firstNewIdx, merged);
    },
    [items, quality, runCompressionForIndex, scalePct]
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
        addFiles(e.clipboardData.files);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const handleRemoveItem = (idx: number) => {
    const target = items[idx];
    if (!target) return;
    if (target.origUrl) URL.revokeObjectURL(target.origUrl);
    if (target.compressedUrl) URL.revokeObjectURL(target.compressedUrl);

    const next = items.filter((_, i) => i !== idx);
    setItems(next);
    if (next.length === 0) {
      setActiveIndex(-1);
      return;
    }
    const nextIdx = Math.min(idx, next.length - 1);
    setActiveIndex(nextIdx);
  };

  const handleLoadSample = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    const sample = await generateSampleImageFile();
    await addFiles([sample]);
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const buildOutName = (origName: string, mime: ImageMimeType) => {
    const dot = origName.lastIndexOf(".");
    const base = dot > 0 ? origName.slice(0, dot) : origName;
    return `${base}-compressed.${mimeToExt(mime)}`;
  };

  const handleBatchZip = async () => {
    if (items.length < 2) return;
    setIsZipping(true);
    try {
      const entries: Array<{ name: string; blob: Blob }> = [];
      for (const item of items) {
        let blob = item.compressedBlob;
        if (!blob) {
          const cfg = buildConfig(item);
          const res =
            cfg.mode === "target"
              ? await compressToTargetBytes(item.img, {
                  origWidth: item.origWidth,
                  origHeight: item.origHeight,
                  mimeType: cfg.mimeType,
                  targetBytes: cfg.targetBytes,
                  bgColor: cfg.bgColor,
                  autoDownscale: cfg.autoDownscale,
                })
              : await renderToBlob(item.img, {
                  width: cfg.width,
                  height: cfg.height,
                  mimeType: cfg.mimeType,
                  quality: cfg.quality,
                  bgColor: cfg.bgColor,
                });
          blob = res.blob;
        }
        entries.push({ name: buildOutName(item.name, format), blob });
      }
      const zip = await createZipBlob(entries);
      triggerDownload(zip, "compressed-images.zip");
    } finally {
      setIsZipping(false);
    }
  };

  const updateSplitFromClientX = (clientX: number) => {
    const rect = splitWrapperRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
    setSplitPercent(pct);
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingSplitRef.current) updateSplitFromClientX(e.clientX);
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const qualityDisabled = format === "image/png" || sizeMode === "target";
  const qualityBadgeText =
    format === "image/png"
      ? "Lossless"
      : sizeMode === "target"
      ? `Auto (${activeItem ? `${Math.round(activeItem.compQuality * 100)}%` : "Auto"})`
      : `${quality}%`;

  const savedPct =
    activeItem?.compressedBlob && activeItem.origSize > 0
      ? ((activeItem.origSize - activeItem.compressedBlob.size) / activeItem.origSize) * 100
      : 0;

  const liveCode = useMemo(() => {
    const w = activeItem?.compWidth || Number(widthInput) || 800;
    const h = activeItem?.compHeight || Number(heightInput) || 600;
    const usedQ = activeItem?.compQuality
      ? activeItem.compQuality.toFixed(2)
      : (quality / 100).toFixed(2);
    return [
      "// HTML5 Canvas Export: Resize & Compress",
      "const canvas = document.createElement('canvas');",
      `canvas.width = ${w};`,
      `canvas.height = ${h};`,
      "",
      "const ctx = canvas.getContext('2d');",
      format === "image/jpeg"
        ? `ctx.fillStyle = '${bgColor}';\nctx.fillRect(0, 0, canvas.width, canvas.height);`
        : "// Preserves transparency for WebP / PNG",
      `ctx.drawImage(imgElement, 0, 0, ${w}, ${h});`,
      "",
      "// Export compressed Blob with custom format & quality",
      "canvas.toBlob((blob) => {",
      "  console.log('Compressed size:', blob.size, 'bytes');",
      `}, '${format}'${format === "image/png" ? "" : `, ${usedQ}`});`,
    ].join("\n");
  }, [activeItem, bgColor, format, heightInput, quality, widthInput]);

  const zoomImgStyle: React.CSSProperties =
    zoomPercent === 0 || !activeItem
      ? {}
      : {
          maxWidth: "none",
          maxHeight: "none",
          width: `${Math.round((activeItem.origWidth * zoomPercent) / 100)}px`,
        };

  return (
    <>
      <a className="skip-link" href="#studioWorkspace">
        Skip to workspace
      </a>

      <header className="studio-header" role="banner">
        <div className="header-left">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
              <rect x="3" y="3" width="18" height="18" rx="4" />
              <circle cx="9" cy="9" r="2" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
          </div>
          <div className="brand-copy">
            <h1>PixelPress Studio</h1>
            <span className="brand-tag">Pro Image Optimizer</span>
          </div>
          <span className="privacy-pill" title="All compression runs locally in your browser">
            <span className="pulse-dot" aria-hidden="true" />
            100% Local
          </span>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn-emerald btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            + Add Pictures
          </button>
          <button type="button" className="btn btn-header-ghost btn-sm" onClick={() => handleLoadSample()}>
            Try Sample
          </button>
          <button
            type="button"
            className="btn btn-header-ghost btn-sm"
            aria-expanded={codeOpen}
            aria-controls="codeModal"
            onClick={() => setCodeOpen((v) => !v)}
          >
            &lt;/&gt; Canvas Code
          </button>
          <button
            type="button"
            className="btn btn-header-ghost btn-sm"
            aria-pressed={theme === "dark"}
            aria-label="Toggle dark mode"
            onClick={toggleTheme}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        aria-label="Choose image files"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml,image/*"
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            addFiles(e.target.files);
            e.target.value = "";
          }
        }}
      />

      <main id="studioWorkspace" className="studio-shell">
        <section className="stage-column" aria-label="Image Comparison Viewport">
          <div className="hud-bar" aria-live="polite">
            <div className="hud-metric">
              <span className="hud-label">Original</span>
              <div className="hud-data">
                <strong>{activeItem ? formatBytes(activeItem.origSize) : "—"}</strong>
                <span className="hud-sub">
                  {activeItem
                    ? `${activeItem.origWidth} × ${activeItem.origHeight} px • ${activeItem.file.type || "image"}`
                    : "Drop an image to begin"}
                </span>
              </div>
            </div>

            <div className="hud-divider" aria-hidden="true">
              &rarr;
            </div>

            <div className="hud-metric hud-metric-output">
              <span className="hud-label">Compressed</span>
              <div className="hud-data">
                <strong>
                  {activeItem?.compressedBlob ? formatBytes(activeItem.compressedBlob.size) : "—"}
                </strong>
                <span className="hud-sub">
                  {activeItem?.compressedBlob
                    ? `${activeItem.compWidth} × ${activeItem.compHeight} px • ${mimeToExt(
                        format
                      ).toUpperCase()}${
                        format === "image/png"
                          ? " (lossless)"
                          : ` @ ${Math.round(activeItem.compQuality * 100)}%`
                      }`
                    : "Waiting"}
                </span>
              </div>
            </div>

            <div className="hud-savings-wrap">
              <span className={`savings-pill${savedPct < 0 ? " larger" : ""}`}>
                {activeItem?.compressedBlob
                  ? savedPct >= 0
                    ? `-${savedPct.toFixed(1)}% smaller`
                    : `+${Math.abs(savedPct).toFixed(1)}% larger`
                  : "0% saved"}
              </span>
              <span className="hud-time">
                {activeItem?.compressedBlob
                  ? `Done in ${activeItem.elapsedMs} ms`
                  : "Client-side Canvas"}
              </span>
            </div>
          </div>

          <div
            className={`viewport-canvas${checkerboard ? " checkerboard" : ""}`}
            onDragEnter={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer?.files) addFiles(e.dataTransfer.files);
            }}
          >
            {!activeItem || !activeItem.compressedUrl ? (
              <div
                className={`drop-hero${dragOver ? " drag-over" : ""}`}
                role="button"
                tabIndex={0}
                aria-label="Drop pictures here, click to browse files, or paste an image from clipboard"
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
              >
                <div className="drop-hero-inner">
                  <div className="hero-icon-ring" aria-hidden="true">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="18" height="18" rx="3" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <path d="M21 15l-5-5L5 21" />
                    </svg>
                  </div>
                  <h2>Drop Pictures Here to Compress &amp; Resize</h2>
                  <p className="hero-desc">
                    Dial in exact <strong>custom quality (1%–100%)</strong>,{" "}
                    <strong>pixel dimensions</strong>, or hit a{" "}
                    <strong>target KB / MB file size</strong> — processed privately in your browser.
                  </p>
                  <div className="hero-format-badges" aria-hidden="true">
                    <span>JPG</span>
                    <span>PNG</span>
                    <span>WebP</span>
                    <span>GIF</span>
                    <span>SVG</span>
                    <span>Batch ZIP</span>
                  </div>
                  <div className="hero-cta-row">
                    <span className="btn btn-emerald">Browse Files</span>
                    <button
                      type="button"
                      className="btn btn-surface"
                      onClick={(e) => handleLoadSample(e)}
                    >
                      Load HD Sample
                    </button>
                  </div>
                  <p className="hero-footnote">
                    Tip: You can also paste screenshots directly with <kbd>Ctrl+V</kbd>
                  </p>
                </div>
              </div>
            ) : peekingOriginal || viewMode === "single" ? (
              <div className="single-view">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={peekingOriginal ? activeItem.origUrl : activeItem.compressedUrl}
                  alt={peekingOriginal ? "Original uncompressed image" : "Compressed output image"}
                  style={zoomImgStyle}
                />
              </div>
            ) : viewMode === "side" ? (
              <div className="side-by-side">
                <figure className="side-card">
                  <figcaption>
                    <span>Original</span>
                    <span className="mono-badge">{formatBytes(activeItem.origSize)}</span>
                  </figcaption>
                  <div className="side-img-box">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={activeItem.origUrl} alt="Original uncompressed image" style={zoomImgStyle} />
                  </div>
                </figure>
                <figure className="side-card">
                  <figcaption>
                    <span>Compressed</span>
                    <span className="mono-badge mono-badge-green">
                      {activeItem.compressedBlob ? formatBytes(activeItem.compressedBlob.size) : ""}
                    </span>
                  </figcaption>
                  <div className="side-img-box">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={activeItem.compressedUrl} alt="Compressed output image" style={zoomImgStyle} />
                  </div>
                </figure>
              </div>
            ) : (
              <div className="comparison-split">
                <div
                  ref={splitWrapperRef}
                  className="split-wrapper"
                  onPointerDown={(e) => {
                    draggingSplitRef.current = true;
                    updateSplitFromClientX(e.clientX);
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="split-img split-orig"
                    src={activeItem.origUrl}
                    alt="Original uncompressed image"
                    style={zoomImgStyle}
                  />
                  <div
                    className="split-clip"
                    style={{ clipPath: `inset(0 0 0 ${splitPercent}%)` }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      className="split-img split-comp"
                      src={activeItem.compressedUrl}
                      alt="Compressed output image"
                      style={zoomImgStyle}
                    />
                  </div>
                  <div
                    className="split-handle"
                    style={{ left: `${splitPercent}%` }}
                    role="slider"
                    tabIndex={0}
                    aria-label="Comparison split position"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(splitPercent)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        setSplitPercent((p) => Math.max(0, p - 5));
                      } else if (e.key === "ArrowRight") {
                        e.preventDefault();
                        setSplitPercent((p) => Math.min(100, p + 5));
                      }
                    }}
                  >
                    <div className="split-line" />
                    <div className="split-knob" aria-hidden="true">
                      &#8596;
                    </div>
                  </div>
                  <span className="stage-tag tag-left">Original</span>
                  <span className="stage-tag tag-right">Compressed</span>
                </div>
              </div>
            )}

            {activeItem && (
              <div className="stage-dock">
                <div className="dock-group" role="tablist" aria-label="Preview mode">
                  <button
                    type="button"
                    className={`dock-tab${viewMode === "split" ? " active" : ""}`}
                    role="tab"
                    aria-selected={viewMode === "split"}
                    onClick={() => setViewMode("split")}
                  >
                    Split
                  </button>
                  <button
                    type="button"
                    className={`dock-tab${viewMode === "side" ? " active" : ""}`}
                    role="tab"
                    aria-selected={viewMode === "side"}
                    onClick={() => setViewMode("side")}
                  >
                    2-Up
                  </button>
                  <button
                    type="button"
                    className={`dock-tab${viewMode === "single" ? " active" : ""}`}
                    role="tab"
                    aria-selected={viewMode === "single"}
                    onClick={() => setViewMode("single")}
                  >
                    Output
                  </button>
                </div>

                <div className="dock-sep" aria-hidden="true" />

                <button
                  type="button"
                  className={`dock-btn${peekingOriginal ? " active" : ""}`}
                  aria-label="Hold to peek original image"
                  onPointerDown={() => setPeekingOriginal(true)}
                  onPointerUp={() => setPeekingOriginal(false)}
                  onPointerLeave={() => setPeekingOriginal(false)}
                  onPointerCancel={() => setPeekingOriginal(false)}
                >
                  Peek Original
                </button>

                <button
                  type="button"
                  className={`dock-btn${checkerboard ? " active" : ""}`}
                  aria-pressed={checkerboard}
                  onClick={() => setCheckerboard((c) => !c)}
                >
                  Grid
                </button>

                <div className="dock-sep" aria-hidden="true" />

                <div className="dock-zoom">
                  <button
                    type="button"
                    className="dock-icon-btn"
                    aria-label="Zoom out"
                    onClick={() => setZoomPercent((z) => (z === 0 ? 75 : Math.max(25, z - 25)))}
                  >
                    &minus;
                  </button>
                  <span className="dock-zoom-val">{zoomPercent === 0 ? "Fit" : `${zoomPercent}%`}</span>
                  <button
                    type="button"
                    className="dock-icon-btn"
                    aria-label="Zoom in"
                    onClick={() => setZoomPercent((z) => (z === 0 ? 100 : Math.min(300, z + 25)))}
                  >
                    +
                  </button>
                  <button type="button" className="dock-btn" onClick={() => setZoomPercent(0)}>
                    Fit
                  </button>
                </div>
              </div>
            )}
          </div>

          {items.length > 0 && (
            <div className="filmstrip-bar" aria-label="Loaded images filmstrip">
              <div className="filmstrip-track">
                {items.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`film-item${idx === activeIndex ? " active" : ""}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Select ${item.name}`}
                    onClick={() => setActiveIndex(idx)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setActiveIndex(idx);
                      }
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="film-thumb" src={item.compressedUrl || item.origUrl} alt="" />
                    <div className="film-meta">
                      <span className="film-name">{item.name}</span>
                      <span className="film-size">
                        {item.compressedBlob
                          ? `${formatBytes(item.origSize)} → ${formatBytes(item.compressedBlob.size)}`
                          : formatBytes(item.origSize)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="film-remove"
                      aria-label={`Remove ${item.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveItem(idx);
                      }}
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="filmstrip-add"
                aria-label="Add more images"
                onClick={() => fileInputRef.current?.click()}
              >
                + Add
              </button>
            </div>
          )}
        </section>

        <aside className="inspector-panel" aria-label="Compression and Size Inspector">
          <div className="inspector-scroll">
            <section className="inspector-section" aria-labelledby="formatHeading">
              <div className="section-head">
                <h2 id="formatHeading">Output Format</h2>
                <span className="section-sub">Canvas encoder</span>
              </div>

              <div className="format-cards" role="radiogroup" aria-label="Output format">
                {(
                  [
                    { mime: "image/webp", name: "WebP", desc: "Smallest + Alpha" },
                    { mime: "image/jpeg", name: "JPEG", desc: "Best for Photos" },
                    { mime: "image/png", name: "PNG", desc: "Lossless" },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.mime}
                    type="button"
                    className={`format-card${format === fmt.mime ? " active" : ""}`}
                    role="radio"
                    aria-checked={format === fmt.mime}
                    onClick={() => setFormat(fmt.mime)}
                  >
                    <span className="fmt-name">{fmt.name}</span>
                    <span className="fmt-desc">{fmt.desc}</span>
                  </button>
                ))}
              </div>

              {format === "image/png" && (
                <div className="callout callout-warn">
                  <strong>PNG Lossless:</strong> <code>canvas.toBlob(&apos;image/png&apos;)</code> ignores
                  quality. Shrink dimensions or use <strong>Target KB/MB</strong> with auto-resize.
                </div>
              )}

              {format === "image/jpeg" && (
                <div className="matte-row">
                  <span className="matte-label">Transparency Fill</span>
                  <div className="matte-swatches">
                    {["#ffffff", "#000000", "#f1f1f1"].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className={`swatch-btn${bgColor.toLowerCase() === hex ? " active" : ""}`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Fill ${hex}`}
                        onClick={() => setBgColor(hex)}
                      />
                    ))}
                    <label className="custom-swatch-wrap" title="Pick custom fill color">
                      <input
                        type="color"
                        value={bgColor}
                        aria-label="JPEG background fill color"
                        onChange={(e) => setBgColor(e.target.value)}
                      />
                      <span className="mono-text">{bgColor.toUpperCase()}</span>
                    </label>
                  </div>
                </div>
              )}
            </section>

            <section className="inspector-section" aria-labelledby="compressionHeading">
              <div className="section-head">
                <h2 id="compressionHeading">Compression Mode</h2>
                <span className="value-badge">{qualityBadgeText}</span>
              </div>

              <div className="pill-switch" role="tablist" aria-label="Compression mode">
                <button
                  type="button"
                  className={`pill-tab${sizeMode === "dimensions" ? " active" : ""}`}
                  role="tab"
                  aria-selected={sizeMode === "dimensions"}
                  onClick={() => setSizeMode("dimensions")}
                >
                  Custom Quality
                </button>
                <button
                  type="button"
                  className={`pill-tab${sizeMode === "target" ? " active" : ""}`}
                  role="tab"
                  aria-selected={sizeMode === "target"}
                  onClick={() => setSizeMode("target")}
                >
                  Target KB / MB
                </button>
              </div>

              {sizeMode === "dimensions" ? (
                <div className="mode-pane">
                  <div className="slider-header">
                    <label htmlFor="qualityRange">Quality Level</label>
                    <div className="stepper-input">
                      <input
                        type="number"
                        className="num-input"
                        min={1}
                        max={100}
                        value={quality}
                        disabled={qualityDisabled}
                        aria-label="Custom quality percentage"
                        onChange={(e) =>
                          setQuality(Math.min(100, Math.max(1, Number(e.target.value) || 80)))
                        }
                      />
                      <span className="num-unit">%</span>
                    </div>
                  </div>
                  <input
                    id="qualityRange"
                    type="range"
                    className="studio-slider"
                    min={1}
                    max={100}
                    value={quality}
                    disabled={qualityDisabled}
                    onChange={(e) => setQuality(Number(e.target.value))}
                  />
                  <div className="chip-grid" role="group" aria-label="Quality presets">
                    {QUALITY_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        className={`chip-btn${quality === p.value ? " active" : ""}`}
                        disabled={qualityDisabled}
                        onClick={() => setQuality(p.value)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mode-pane">
                  <div className="target-input-grid">
                    <div className="field-box flex-1">
                      <label htmlFor="targetSizeInput">Max File Size</label>
                      <input
                        id="targetSizeInput"
                        type="number"
                        className="studio-input"
                        min={1}
                        value={targetSize}
                        onChange={(e) => setTargetSize(Math.max(1, Number(e.target.value) || 1))}
                      />
                    </div>
                    <div className="field-box unit-box">
                      <label htmlFor="targetUnitSelect">Unit</label>
                      <select
                        id="targetUnitSelect"
                        className="studio-input"
                        value={targetUnit}
                        onChange={(e) => setTargetUnit(e.target.value as "KB" | "MB")}
                      >
                        <option value="KB">KB</option>
                        <option value="MB">MB</option>
                      </select>
                    </div>
                  </div>

                  <div className="chip-grid" role="group" aria-label="Target file size presets">
                    {TARGET_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        className={`chip-btn${
                          targetSize === p.value && targetUnit === p.unit ? " active" : ""
                        }`}
                        onClick={() => {
                          setTargetSize(p.value);
                          setTargetUnit(p.unit);
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={autoDownscale}
                      onChange={(e) => setAutoDownscale(e.target.checked)}
                    />
                    <span>Auto-downscale dimensions if lowest quality exceeds target</span>
                  </label>

                  <div
                    className={`callout${
                      activeItem?.targetInfo && !activeItem.targetInfo.hitTarget ? " callout-warn" : ""
                    }`}
                    aria-live="polite"
                  >
                    {activeItem?.targetInfo && activeItem.compressedBlob
                      ? activeItem.targetInfo.hitTarget
                        ? `Target met: ${formatBytes(activeItem.compressedBlob.size)} (≤ ${formatBytes(
                            activeItem.targetInfo.targetBytes
                          )}) at ${Math.round(activeItem.compQuality * 100)}% quality in ${
                            activeItem.targetInfo.iterations
                          } passes.`
                        : `Minimum reached at ${formatBytes(
                            activeItem.compressedBlob.size
                          )} (target ${formatBytes(
                            activeItem.targetInfo.targetBytes
                          )}). Enable auto-downscale or switch to WebP/JPEG.`
                      : "Binary-searches quality to fit under your exact file size budget."}
                  </div>
                </div>
              )}
            </section>

            <section className="inspector-section" aria-labelledby="dimensionsHeading">
              <div className="section-head">
                <h2 id="dimensionsHeading">Custom Dimensions</h2>
                <span className="value-badge">{scalePct}%</span>
              </div>

              <div className="dims-grid">
                <div className="field-box">
                  <label htmlFor="widthInput">Width (px)</label>
                  <input
                    id="widthInput"
                    type="number"
                    className="studio-input"
                    min={1}
                    max={16000}
                    placeholder="Auto"
                    value={widthInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWidthInput(val);
                      const w = Number(val);
                      if (activeItem && lockAspect && w > 0) {
                        setHeightInput(
                          String(Math.max(1, Math.round((w * activeItem.origHeight) / activeItem.origWidth)))
                        );
                      }
                      if (activeItem && w > 0) {
                        setScalePct(Math.min(100, Math.max(1, Math.round((w / activeItem.origWidth) * 100))));
                      }
                    }}
                  />
                </div>

                <button
                  type="button"
                  className={`aspect-btn${lockAspect ? " active" : ""}`}
                  aria-pressed={lockAspect}
                  aria-label="Lock aspect ratio"
                  title="Lock aspect ratio"
                  onClick={() => setLockAspect((v) => !v)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                </button>

                <div className="field-box">
                  <label htmlFor="heightInput">Height (px)</label>
                  <input
                    id="heightInput"
                    type="number"
                    className="studio-input"
                    min={1}
                    max={16000}
                    placeholder="Auto"
                    value={heightInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setHeightInput(val);
                      const h = Number(val);
                      if (activeItem && lockAspect && h > 0) {
                        setWidthInput(
                          String(Math.max(1, Math.round((h * activeItem.origWidth) / activeItem.origHeight)))
                        );
                      }
                    }}
                  />
                </div>
              </div>

              <div className="slider-header">
                <label htmlFor="scaleRange">Scale Factor</label>
              </div>
              <input
                id="scaleRange"
                type="range"
                className="studio-slider"
                min={5}
                max={100}
                value={scalePct}
                onChange={(e) => {
                  const pct = Number(e.target.value);
                  setScalePct(pct);
                  if (activeItem) {
                    setWidthInput(String(Math.max(1, Math.round((activeItem.origWidth * pct) / 100))));
                    setHeightInput(String(Math.max(1, Math.round((activeItem.origHeight * pct) / 100))));
                  }
                }}
              />

              <div className="chip-grid" role="group" aria-label="Dimension presets">
                {[100, 75, 50].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className="chip-btn"
                    onClick={() => {
                      setScalePct(pct);
                      if (activeItem) {
                        setWidthInput(String(Math.max(1, Math.round((activeItem.origWidth * pct) / 100))));
                        setHeightInput(String(Math.max(1, Math.round((activeItem.origHeight * pct) / 100))));
                      }
                    }}
                  >
                    {pct === 100 ? "Original" : `${pct}%`}
                  </button>
                ))}
                {(
                  [
                    { label: "1080p", w: 1920, h: 1080 },
                    { label: "720p", w: 1280, h: 720 },
                    { label: "800×600", w: 800, h: 600 },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="chip-btn"
                    onClick={() => {
                      if (!activeItem) {
                        setWidthInput(String(p.w));
                        setHeightInput(String(p.h));
                        return;
                      }
                      const ratio = Math.min(
                        p.w / activeItem.origWidth,
                        p.h / activeItem.origHeight,
                        preventUpscale ? 1 : 999
                      );
                      setWidthInput(String(Math.max(1, Math.round(activeItem.origWidth * ratio))));
                      setHeightInput(String(Math.max(1, Math.round(activeItem.origHeight * ratio))));
                      setScalePct(Math.min(100, Math.round(ratio * 100)));
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={preventUpscale}
                  onChange={(e) => setPreventUpscale(e.target.checked)}
                />
                <span>Prevent upscaling past original pixels</span>
              </label>

              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={livePreview}
                  onChange={(e) => setLivePreview(e.target.checked)}
                />
                <span>Live preview while dragging sliders</span>
              </label>
            </section>
          </div>

          <div className="inspector-footer">
            <button
              type="button"
              className="btn btn-emerald btn-block"
              disabled={!activeItem?.compressedBlob}
              onClick={() => {
                if (activeItem?.compressedBlob) {
                  triggerDownload(activeItem.compressedBlob, buildOutName(activeItem.name, format));
                }
              }}
            >
              {activeItem?.compressedBlob
                ? `Download ${mimeToExt(format).toUpperCase()} (${formatBytes(
                    activeItem.compressedBlob.size
                  )})`
                : "Download Compressed"}
            </button>
            <div className="footer-sub-actions">
              <button
                type="button"
                className="btn btn-surface btn-sm flex-1"
                disabled={!activeItem || isCompressing}
                onClick={() => runCompressionForIndex(activeIndex, items)}
              >
                {isCompressing ? "Working..." : "Re-compress"}
              </button>
              {items.length >= 2 && (
                <button
                  type="button"
                  className="btn btn-surface btn-sm flex-1"
                  disabled={isZipping}
                  onClick={handleBatchZip}
                >
                  {isZipping ? "Zipping..." : "Batch ZIP"}
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost-muted btn-sm"
                disabled={!activeItem}
                onClick={() => {
                  setFormat("image/webp");
                  setQuality(80);
                  setScalePct(100);
                  setPreventUpscale(true);
                  setLockAspect(true);
                  setSizeMode("dimensions");
                  if (activeItem) {
                    setWidthInput(String(activeItem.origWidth));
                    setHeightInput(String(activeItem.origHeight));
                  }
                }}
              >
                Reset
              </button>
            </div>
          </div>
        </aside>
      </main>

      {codeOpen && (
        <>
          <div className="drawer-backdrop" onClick={() => setCodeOpen(false)} />
          <section
            id="codeModal"
            className="code-slideover"
            role="dialog"
            aria-modal="true"
            aria-labelledby="codeDrawerHeading"
          >
            <div className="slideover-head">
              <div>
                <span className="w3-ref-pill">Developer Snippet</span>
                <h2 id="codeDrawerHeading">HTML5 Canvas Export Code</h2>
              </div>
              <button
                type="button"
                className="btn btn-ghost-muted btn-sm"
                aria-label="Close code reference"
                onClick={() => setCodeOpen(false)}
              >
                &times; Close
              </button>
            </div>
            <p className="slideover-desc">
              Live JavaScript snippet using <code>ctx.drawImage()</code> and{" "}
              <code>canvas.toBlob()</code> matching your active output settings.
            </p>
            <div className="code-box-wrap">
              <button
                type="button"
                className="btn btn-emerald btn-sm copy-floating"
                onClick={async () => {
                  await navigator.clipboard.writeText(liveCode);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1500);
                }}
              >
                {copiedCode ? "Copied!" : "Copy Code"}
              </button>
              <pre className="code-pre">
                <code>{liveCode}</code>
              </pre>
            </div>
          </section>
        </>
      )}
    </>
  );
}
