import { PRINT_JOB_OWNER } from "@/files/printer/common";
import {
  GHOSTSCRIPT_A4_ARGUMENTS,
  parsePbm,
  pdfToPageImages,
  POINTS_PER_INCH,
  POINTS_PER_MM,
} from "@/files/printer/ghostscript";

// The laser printer speaks the language of the open source brlaser driver (Owl-Maintain/brlaser 6.2.7: job.cc, line.cc
// and block.h), written here because brlaser is a CUPS filter and the Windows server has no CUPS
const BROTHER_DPI = 600;
const BITS_PER_BYTE = 8;
// The HL-L2310D starts each line about 5 mm in from the paper edge, which brlaser leaves to the application: a page with
// 1 cm margins printed with 16 mm on the left and 6 mm on the right. Cut in whole bytes of 8 dots
const BROTHER_LEFT_OFFSET_MM = 5;
const BROTHER_LEFT_OFFSET_BYTES = Math.round(
  (BROTHER_LEFT_OFFSET_MM * POINTS_PER_MM * BROTHER_DPI) / POINTS_PER_INCH / BITS_PER_BYTE,
);
const BROTHER_JOB_START_PADDING_BYTES = 128;
const PJL_UNIVERSAL_EXIT = "\x1b%-12345X";
const BROTHER_JOB_SETTINGS = [
  ["RAS1200MODE", "FALSE"],
  ["RESOLUTION", String(BROTHER_DPI)],
  ["ECONOMODE", "OFF"],
  ["SOURCETRAY", "AUTO"],
  ["MEDIATYPE", ""],
  ["PAPER", "A4"],
  ["PAGEPROTECT", "AUTO"],
  ["ORIENTATION", "PORTRAIT"],
];
const BROTHER_LINES_PER_BAND = 64;
const BROTHER_MAX_BLOCK_BYTES = 16_350;
const BROTHER_MAX_LINE_EDITS = 254;
const BROTHER_BLANK_LINE = 0xff;
const BROTHER_OVERFLOW_BYTE = 255;
const BROTHER_EDIT_FIELD_BITS = 7;
const BROTHER_SUBSTITUTE = { countBits: 3, flag: 0 };
const BROTHER_REPEAT = { countBits: 5, flag: 0x80 };
const BROTHER_MIN_REPEAT_BYTES = 2;

// A number too big for its field goes on in the bytes after the edit, as 255s and the remainder
function brotherOverflow(value: number) {
  if (value < 0) return [];
  return [
    ...Array.from({ length: Math.floor(value / BROTHER_OVERFLOW_BYTE) }, () => BROTHER_OVERFLOW_BYTE),
    value % BROTHER_OVERFLOW_BYTE,
  ];
}

// An edit starts with a byte holding its kind, then how many bytes it skips and how many it writes
function brotherEditHeader({ countBits, flag }: typeof BROTHER_SUBSTITUTE, offset: number, count: number) {
  const maxCount = (1 << countBits) - 1;
  const maxOffset = (1 << (BROTHER_EDIT_FIELD_BITS - countBits)) - 1;
  return [
    flag | (Math.min(offset, maxOffset) << countBits) | Math.min(count, maxCount),
    ...brotherOverflow(offset - maxOffset),
    ...brotherOverflow(count - maxCount),
  ];
}

function brotherSubstitute(offset: number, bytes: Buffer) {
  return [...brotherEditHeader(BROTHER_SUBSTITUTE, offset, bytes.length - 1), ...bytes];
}

// How many bytes are better written as they are than as a repeat, or left as they were on the line above
function getBrotherSubstituteLength(line: Buffer, reference: Buffer, start: number, end: number) {
  let previous = start;
  for (let index = start; index + 1 < end; index++) {
    if (line[index] === reference[index] && line[index + 1] === reference[index + 1]) return index - start;
    if (line[index] === line[index + 1] && line[index] === line[previous]) return previous - start;
    previous = index;
  }
  return end - start;
}

// A line is the edits that turn the line above it into it, or the whole line when there is no line above
function encodeBrotherLine(line: Buffer, reference?: Buffer) {
  if (line.every((byte) => byte === 0)) return [BROTHER_BLANK_LINE];
  if (reference === undefined) return [1, ...brotherSubstitute(0, line)];

  let end = line.length;
  while (end > 0 && line[end - 1] === reference[end - 1]) end--;
  const output = [0];
  let editCount = 0;
  let position = 0;
  while (position < end) {
    const start = position;
    while (line[position] === reference[position]) position++;
    const offset = position - start;
    editCount++;
    if (editCount === BROTHER_MAX_LINE_EDITS) {
      output.push(...brotherSubstitute(offset, line.subarray(position, end)));
      break;
    }
    const substituteLength = getBrotherSubstituteLength(line, reference, position, end);
    if (substituteLength > 0) {
      output.push(...brotherSubstitute(offset, line.subarray(position, position + substituteLength)));
      position += substituteLength;
      continue;
    }
    let repeatEnd = position + BROTHER_MIN_REPEAT_BYTES;
    while (repeatEnd < end && line[repeatEnd] === line[position]) repeatEnd++;
    output.push(
      ...brotherEditHeader(BROTHER_REPEAT, offset, repeatEnd - position - BROTHER_MIN_REPEAT_BYTES),
      line[position],
    );
    position = repeatEnd;
  }
  output[0] = editCount;
  return output;
}

// The lines go in blocks, and every band of lines starts again from a whole line
function brotherPage(pbm: Buffer, leftOffsetBytes: number) {
  const { bits, bytesPerRow, height } = parsePbm(pbm);
  const chunks = [Buffer.from("\x1b*b1030m")];
  let block: Array<Array<number>> = [];
  let blockBytes = 0;
  const flush = () => {
    if (blockBytes === 0) return;
    chunks.push(
      Buffer.from(`${blockBytes + 2}w`),
      Buffer.from([0, block.length]),
      ...block.map((line) => Buffer.from(line)),
    );
    block = [];
    blockBytes = 0;
  };

  const getLine = (row: number) => bits.subarray(row * bytesPerRow + leftOffsetBytes, (row + 1) * bytesPerRow);
  for (let row = 0; row < height; row++) {
    let encoded = row % BROTHER_LINES_PER_BAND === 0 ? undefined : encodeBrotherLine(getLine(row), getLine(row - 1));
    if (encoded === undefined || blockBytes + encoded.length >= BROTHER_MAX_BLOCK_BYTES) {
      flush();
      encoded = encodeBrotherLine(getLine(row));
    }
    block.push(encoded);
    blockBytes += encoded.length;
  }
  flush();
  chunks.push(Buffer.from("1030M\f"));
  return Buffer.concat(chunks);
}

// The left offset is cut from every line, so the tests compare a job with none to the one brlaser writes
export function pbmPagesToBrotherLaser(pbmPages: Array<Buffer>, leftOffsetBytes = 0) {
  const settings = BROTHER_JOB_SETTINGS.map(([name, value]) => `@PJL SET ${name} = ${value}\n`).join("");
  return Buffer.concat([
    Buffer.alloc(BROTHER_JOB_START_PADDING_BYTES),
    Buffer.from(`${PJL_UNIVERSAL_EXIT}@PJL\n@PJL JOB NAME="${PRINT_JOB_OWNER}"\n`),
    Buffer.from(`${PJL_UNIVERSAL_EXIT}@PJL\n${settings}@PJL ENTER LANGUAGE = PCL\n\x1bE\x1b&l1X\x1b&l0S`),
    ...pbmPages.map((pbm) => brotherPage(pbm, leftOffsetBytes)),
    Buffer.from(`${PJL_UNIVERSAL_EXIT}@PJL\n@PJL EOJ NAME="${PRINT_JOB_OWNER}"\n${PJL_UNIVERSAL_EXIT}\n`),
  ]);
}

export async function pdfToBrotherLaser(pdf: Buffer) {
  return pbmPagesToBrotherLaser(
    await pdfToPageImages(pdf, [...GHOSTSCRIPT_A4_ARGUMENTS, "-sDEVICE=pbmraw", `-r${BROTHER_DPI}`]),
    BROTHER_LEFT_OFFSET_BYTES,
  );
}
