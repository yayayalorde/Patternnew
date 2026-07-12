const imageInput = document.getElementById("imageInput");
const imageList = document.getElementById("imageList");
const clearImagesButton = document.getElementById("clearImages");
const createPatternButton = document.getElementById("createPattern");
const newLayoutButton = document.getElementById("newLayout");
const downloadTileButton = document.getElementById("downloadTile");
const downloadPreviewButton = document.getElementById("downloadPreview");
const statusText = document.getElementById("status");

const tileCanvas = document.getElementById("tileCanvas");
const tileContext = tileCanvas.getContext("2d");
const previewCanvas = document.getElementById("previewCanvas");
const previewContext = previewCanvas.getContext("2d");
const previewWrap = document.getElementById("previewWrap");
const zoomSlider = document.getElementById("zoomSlider");
const zoomValue = document.getElementById("zoomValue");
const resetViewButton = document.getElementById("resetView");

const a4Canvas = document.createElement("canvas");
a4Canvas.width = 2480;
a4Canvas.height = 3508;
const a4Context = a4Canvas.getContext("2d");

let previewZoom = 1;
let previewCentreX = a4Canvas.width / 2;
let previewCentreY = a4Canvas.height / 2;
let draggingPreview = false;
let previousPointerX = 0;
let previousPointerY = 0;

let images = [];
let currentTileReady = false;

function numberValue(id) {
  return Number(document.getElementById(id).value);
}

function seededRandom(seed) {
  let value = seed % 2147483647;
  if (value <= 0) value += 2147483646;

  return function () {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

function randomBetween(rng, min, max) {
  return min + (max - min) * rng();
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        image,
        name: file.name,
        width: image.naturalWidth,
        height: image.naturalHeight
      });
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not open ${file.name}`));
    };

    image.src = url;
  });
}

imageInput.addEventListener("change", async (event) => {
  const files = [...event.target.files];

  for (const file of files) {
    try {
      images.push(await loadImage(file));
    } catch (error) {
      alert(error.message);
    }
  }

  updateImageList();
});

clearImagesButton.addEventListener("click", () => {
  images = [];
  currentTileReady = false;
  updateImageList();
  previewContext.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
  statusText.textContent = "Add at least one drawing to begin.";
});

function updateImageList() {
  if (!images.length) {
    imageList.textContent = "No drawings selected.";
    return;
  }

  imageList.textContent =
    `${images.length} drawing(s): ` +
    images
      .map((item) => `${item.name} (${item.width} × ${item.height}px)`)
      .join(", ");
}

function getSettings() {
  const settings = {
    style: document.getElementById("patternStyle").value,
    tileWidth: numberValue("tileWidth"),
    tileHeight: numberValue("tileHeight"),
    motifWidth: numberValue("motifWidth"),
    columns: numberValue("columns"),
    rows: numberValue("rows"),
    rotation: numberValue("rotation"),
    sizeVariation: numberValue("sizeVariation"),
    positionVariation: numberValue("positionVariation"),
    minimumGap: numberValue("minimumGap"),
    seed: numberValue("seed"),
    preventOverlap: document.getElementById("preventOverlap").checked,
    background: document.getElementById("background").value
  };

  if (settings.tileWidth < 100 || settings.tileHeight < 100) {
    throw new Error("Tile width and height must be at least 100 pixels.");
  }

  if (settings.motifWidth < 5) {
    throw new Error("Drawing width must be at least 5 pixels.");
  }

  if (settings.columns < 1 || settings.rows < 1) {
    throw new Error("Rows and columns must be at least 1.");
  }

  return settings;
}

function shortestWrappedDistance(a, b, size) {
  const direct = Math.abs(a - b);
  return Math.min(direct, size - direct);
}

function positionIsClear(candidate, placed, settings) {
  for (const other of placed) {
    const dx = shortestWrappedDistance(
      candidate.x,
      other.x,
      settings.tileWidth
    );

    const dy = shortestWrappedDistance(
      candidate.y,
      other.y,
      settings.tileHeight
    );

    const required = candidate.radius + other.radius + settings.minimumGap;

    if (dx * dx + dy * dy < required * required) {
      return false;
    }
  }

  return true;
}

function drawWrapped(ctx, image, centreX, centreY, width, height, angle, tileWidth, tileHeight) {
  for (const offsetX of [-tileWidth, 0, tileWidth]) {
    for (const offsetY of [-tileHeight, 0, tileHeight]) {
      const x = centreX + offsetX;
      const y = centreY + offsetY;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(image, -width / 2, -height / 2, width, height);
      ctx.restore();
    }
  }
}

function createPattern() {
  if (!images.length) {
    alert("Please add at least one drawing first.");
    return;
  }

  let settings;

  try {
    settings = getSettings();
  } catch (error) {
    alert(error.message);
    return;
  }

  const smallestSourceWidth = Math.min(...images.map((item) => item.width));

  if (settings.motifWidth > smallestSourceWidth) {
    statusText.textContent =
      `Warning: drawing width is ${settings.motifWidth}px, but the smallest ` +
      `uploaded drawing is only ${smallestSourceWidth}px wide. ` +
      "The pattern may look pixelated. Export a larger PNG from Procreate " +
      "or reduce Drawing width.";
  }

  tileCanvas.width = settings.tileWidth;
  tileCanvas.height = settings.tileHeight;

  tileContext.imageSmoothingEnabled = true;
  tileContext.imageSmoothingQuality = "high";
  tileContext.clearRect(0, 0, tileCanvas.width, tileCanvas.height);
  tileContext.fillStyle = settings.background;
  tileContext.fillRect(0, 0, tileCanvas.width, tileCanvas.height);

  const rng = seededRandom(settings.seed);
  const cellWidth = settings.tileWidth / settings.columns;
  const cellHeight = settings.tileHeight / settings.rows;
  const placed = [];

  const fixedLayout = [
    "Straight Grid",
    "Half Drop",
    "Brick"
  ].includes(settings.style);

  const requested = settings.rows * settings.columns;
  let placedCount = 0;

  for (let row = 0; row < settings.rows; row++) {
    for (let column = 0; column < settings.columns; column++) {
      const source = images[Math.floor(rng() * images.length)].image;

      let scale = 1;
      let angleDegrees = 0;

      if (!fixedLayout) {
        const variation = settings.sizeVariation / 100;
        scale = randomBetween(rng, 1 - variation, 1 + variation);
        angleDegrees = randomBetween(rng, -settings.rotation, settings.rotation);
      }

      const width = settings.motifWidth * scale;
      const height = source.height * (width / source.width);
      const angle = angleDegrees * Math.PI / 180;

      const rotatedWidth =
        Math.abs(width * Math.cos(angle)) +
        Math.abs(height * Math.sin(angle));

      const rotatedHeight =
        Math.abs(width * Math.sin(angle)) +
        Math.abs(height * Math.cos(angle));

      const radius = Math.hypot(rotatedWidth, rotatedHeight) / 2;

      const attempts = settings.preventOverlap && !fixedLayout ? 500 : 1;
      let candidate = null;

      for (let attempt = 0; attempt < attempts; attempt++) {
        let x = (column + 0.5) * cellWidth;
        let y = (row + 0.5) * cellHeight;

        if (settings.style === "Half Drop" && row % 2 === 1) {
          x += cellWidth / 2;
        } else if (settings.style === "Brick" && column % 2 === 1) {
          y += cellHeight / 2;
        } else if (settings.style === "Random Grid") {
          const xJitter = cellWidth * settings.positionVariation / 100 / 2;
          const yJitter = cellHeight * settings.positionVariation / 100 / 2;

          x += randomBetween(rng, -xJitter, xJitter);
          y += randomBetween(rng, -yJitter, yJitter);
        } else if (settings.style === "Random Scatter") {
          x = randomBetween(rng, 0, settings.tileWidth);
          y = randomBetween(rng, 0, settings.tileHeight);
        }

        x = ((x % settings.tileWidth) + settings.tileWidth) % settings.tileWidth;
        y = ((y % settings.tileHeight) + settings.tileHeight) % settings.tileHeight;

        const testCandidate = { x, y, radius };

        if (
          fixedLayout ||
          !settings.preventOverlap ||
          positionIsClear(testCandidate, placed, settings)
        ) {
          candidate = testCandidate;
          break;
        }
      }

      if (!candidate) {
        continue;
      }

      drawWrapped(
        tileContext,
        source,
        candidate.x,
        candidate.y,
        width,
        height,
        angle,
        settings.tileWidth,
        settings.tileHeight
      );

      placed.push(candidate);
      placedCount++;
    }
  }

  currentTileReady = true;
  previewZoom = 1;
  previewCentreX = a4Canvas.width / 2;
  previewCentreY = a4Canvas.height / 2;
  zoomSlider.value = "1";
  drawPreview(settings.background);

  if (placedCount < requested) {
    statusText.textContent =
      `Placed ${placedCount} of ${requested} drawings. ` +
      "Try a larger tile, smaller drawings, fewer rows/columns, or a smaller gap.";
  } else {
    statusText.textContent =
      `Created ${settings.tileWidth} × ${settings.tileHeight}px seamless tile ` +
      `with ${placedCount} drawings.`;
  }
}

function buildA4Preview(background) {
  a4Context.setTransform(1, 0, 0, 1, 0, 0);
  a4Context.imageSmoothingEnabled = true;
  a4Context.imageSmoothingQuality = "high";
  a4Context.fillStyle = background;
  a4Context.fillRect(0, 0, a4Canvas.width, a4Canvas.height);

  for (let y = 0; y < a4Canvas.height; y += tileCanvas.height) {
    for (let x = 0; x < a4Canvas.width; x += tileCanvas.width) {
      a4Context.drawImage(tileCanvas, x, y);
    }
  }

  // Exact 300 DPI measurements: 10 cm × 2 cm.
  const guideWidth = Math.round((10 / 2.54) * 300);
  const guideHeight = Math.round((2 / 2.54) * 300);

  a4Context.save();
  a4Context.fillStyle = "rgba(255,255,255,0.72)";
  a4Context.fillRect(0, 0, guideWidth, guideHeight);
  a4Context.strokeStyle = "#e00000";
  a4Context.lineWidth = 10;
  a4Context.strokeRect(5, 5, guideWidth - 10, guideHeight - 10);

  a4Context.fillStyle = "#b00000";
  a4Context.font = "bold 52px system-ui, sans-serif";
  a4Context.textBaseline = "middle";
  a4Context.fillText("10 cm × 2 cm", 35, guideHeight / 2);
  a4Context.restore();
}

function clampPreviewCentre() {
  const sourceWidth = a4Canvas.width / previewZoom;
  const sourceHeight = a4Canvas.height / previewZoom;

  const halfWidth = sourceWidth / 2;
  const halfHeight = sourceHeight / 2;

  previewCentreX = Math.max(
    halfWidth,
    Math.min(a4Canvas.width - halfWidth, previewCentreX)
  );

  previewCentreY = Math.max(
    halfHeight,
    Math.min(a4Canvas.height - halfHeight, previewCentreY)
  );
}

function drawPreview(background) {
  buildA4Preview(background);

  const availableWidth = Math.max(260, previewWrap.clientWidth - 24);
  const availableHeight = Math.max(360, previewWrap.clientHeight - 24);
  const a4Ratio = a4Canvas.width / a4Canvas.height;

  let displayWidth = availableWidth;
  let displayHeight = displayWidth / a4Ratio;

  if (displayHeight > availableHeight) {
    displayHeight = availableHeight;
    displayWidth = displayHeight * a4Ratio;
  }

  const dpr = Math.max(1, window.devicePixelRatio || 1);

  previewCanvas.style.width = `${Math.round(displayWidth)}px`;
  previewCanvas.style.height = `${Math.round(displayHeight)}px`;
  previewCanvas.width = Math.round(displayWidth * dpr);
  previewCanvas.height = Math.round(displayHeight * dpr);

  previewContext.setTransform(dpr, 0, 0, dpr, 0, 0);
  previewContext.imageSmoothingEnabled = true;
  previewContext.imageSmoothingQuality = "high";
  previewContext.clearRect(0, 0, displayWidth, displayHeight);

  clampPreviewCentre();

  const sourceWidth = a4Canvas.width / previewZoom;
  const sourceHeight = a4Canvas.height / previewZoom;
  const sourceX = previewCentreX - sourceWidth / 2;
  const sourceY = previewCentreY - sourceHeight / 2;

  previewContext.drawImage(
    a4Canvas,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    displayWidth,
    displayHeight
  );

  zoomValue.textContent = `${Math.round(previewZoom * 100)}%`;
}

function resetPreviewView() {
  previewZoom = 1;
  previewCentreX = a4Canvas.width / 2;
  previewCentreY = a4Canvas.height / 2;
  zoomSlider.value = "1";

  if (currentTileReady) {
    drawPreview(document.getElementById("background").value);
  }
}

zoomSlider.addEventListener("input", () => {
  previewZoom = Number(zoomSlider.value);
  if (currentTileReady) {
    drawPreview(document.getElementById("background").value);
  } else {
    zoomValue.textContent = `${Math.round(previewZoom * 100)}%`;
  }
});

resetViewButton.addEventListener("click", resetPreviewView);

previewCanvas.addEventListener("pointerdown", (event) => {
  if (!currentTileReady || previewZoom <= 1) return;

  draggingPreview = true;
  previousPointerX = event.clientX;
  previousPointerY = event.clientY;
  previewCanvas.classList.add("dragging");
  previewCanvas.setPointerCapture(event.pointerId);
});

previewCanvas.addEventListener("pointermove", (event) => {
  if (!draggingPreview) return;

  const displayWidth = previewCanvas.getBoundingClientRect().width;
  const displayHeight = previewCanvas.getBoundingClientRect().height;
  const sourceWidth = a4Canvas.width / previewZoom;
  const sourceHeight = a4Canvas.height / previewZoom;

  const deltaX = event.clientX - previousPointerX;
  const deltaY = event.clientY - previousPointerY;

  previewCentreX -= deltaX * (sourceWidth / displayWidth);
  previewCentreY -= deltaY * (sourceHeight / displayHeight);

  previousPointerX = event.clientX;
  previousPointerY = event.clientY;

  drawPreview(document.getElementById("background").value);
});

function stopPreviewDrag(event) {
  if (!draggingPreview) return;
  draggingPreview = false;
  previewCanvas.classList.remove("dragging");

  if (event.pointerId !== undefined && previewCanvas.hasPointerCapture(event.pointerId)) {
    previewCanvas.releasePointerCapture(event.pointerId);
  }
}

previewCanvas.addEventListener("pointerup", stopPreviewDrag);
previewCanvas.addEventListener("pointercancel", stopPreviewDrag);


function getExportDimensions() {
  const preset = document.getElementById("exportSize").value;

  const presets = {
    a4p: [2480, 3508],
    a4l: [3508, 2480],
    a3p: [3508, 4961],
    a3l: [4961, 3508],
    "12x12": [3600, 3600],
    "8x8": [2400, 2400],
    "6x6": [1800, 1800]
  };

  if (preset === "original") {
    return [tileCanvas.width, tileCanvas.height];
  }

  if (preset === "custom") {
    return [numberValue("customWidth"), numberValue("customHeight")];
  }

  return presets[preset];
}

function buildExportCanvas(width, height) {
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = width;
  exportCanvas.height = height;

  const ctx = exportCanvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  for (let y = 0; y < height; y += tileCanvas.height) {
    for (let x = 0; x < width; x += tileCanvas.width) {
      ctx.drawImage(tileCanvas, x, y);
    }
  }

  return exportCanvas;
}

function downloadCanvas(canvas, filename) {
  canvas.toBlob((blob) => {
    if (!blob) {
      alert("The image could not be created.");
      return;
    }

    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();

    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, "image/png");
}

createPatternButton.addEventListener("click", createPattern);

newLayoutButton.addEventListener("click", () => {
  const seedInput = document.getElementById("seed");
  seedInput.value = Number(seedInput.value || 0) + 1;
  if (images.length) createPattern();
});

downloadTileButton.addEventListener("click", () => {
  if (!currentTileReady) {
    createPattern();
    if (!currentTileReady) return;
  }

  const [width, height] = getExportDimensions();
  const exportCanvas = buildExportCanvas(width, height);

  downloadCanvas(
    exportCanvas,
    `pattern_${width}x${height}.png`
  );
});

downloadPreviewButton.addEventListener("click", () => {
  if (!currentTileReady) {
    createPattern();
    if (!currentTileReady) return;
  }

  buildA4Preview(document.getElementById("background").value);
  downloadCanvas(a4Canvas, "pattern_A4_preview_10cm_by_2cm_guide.png");
});

window.addEventListener("resize", () => {
  if (currentTileReady) {
    drawPreview(document.getElementById("background").value);
  }
});
