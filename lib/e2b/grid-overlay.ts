import sharp from "sharp";

const GRID_SPACING = 50;

export async function addGridOverlay(screenshotBuffer: Buffer): Promise<Buffer> {
  const metadata = await sharp(screenshotBuffer).metadata();
  const WIDTH = metadata.width || 1024;
  const HEIGHT = metadata.height || 768;

  let svgLines = "";
  
  for (let x = 0; x <= WIDTH; x += GRID_SPACING) {
    svgLines += `<line x1="${x}" y1="0" x2="${x}" y2="${HEIGHT}" stroke="rgba(255,0,0,0.3)" stroke-width="1"/>`;
  }
  
  for (let y = 0; y <= HEIGHT; y += GRID_SPACING) {
    svgLines += `<line x1="0" y1="${y}" x2="${WIDTH}" y2="${y}" stroke="rgba(255,0,0,0.3)" stroke-width="1"/>`;
  }

  let svgLabels = "";
  for (let x = 0; x <= WIDTH; x += GRID_SPACING) {
    svgLabels += `<text x="${x + 2}" y="10" font-family="Arial" font-size="8" fill="red" font-weight="bold">${x}</text>`;
  }
  for (let y = GRID_SPACING; y <= HEIGHT; y += GRID_SPACING) {
    svgLabels += `<text x="2" y="${y - 2}" font-family="Arial" font-size="8" fill="red" font-weight="bold">${y}</text>`;
  }

  const svgOverlay = `
    <svg width="${WIDTH}" height="${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
      ${svgLines}
      ${svgLabels}
    </svg>
  `;

  const result = await sharp(screenshotBuffer)
    .composite([
      {
        input: Buffer.from(svgOverlay),
        top: 0,
        left: 0,
      },
    ])
    .png()
    .toBuffer();

  return result;
}
