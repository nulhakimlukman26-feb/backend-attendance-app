const { execFile } = require('node:child_process');
const path = require('node:path');

const verifierDir = path.resolve(__dirname, '../../face-verification');
const python = path.join(verifierDir, '.runtime/bin/python');
const script = path.join(verifierDir, 'verify.py');
const templateBytes = 128 * 4; // SFace 2021dec, little-endian float32
const maxConcurrentChecks = 4;
const workerResults = new Set(['INVALID_ENROLLMENT', 'INVALID_PHOTO', 'FACE_NOT_FOUND', 'MULTIPLE_FACES', 'FACE_MISMATCH', 'LIVENESS_MOTION', 'LIVENESS_FAILED']);
let activeChecks = 0;

async function verifyAttendanceFace(template, selfie, turns, firstTurn) {
  const enrolling = template === null;
  if (!enrolling && (!Buffer.isBuffer(template) || template.length !== templateBytes)) {
    return { code: 'INVALID_ENROLLMENT' };
  }
  if (!['LEFT', 'RIGHT'].includes(firstTurn) || turns?.length !== 2) return { code: 'LIVENESS_MOTION' };
  const frames = [template ?? Buffer.alloc(0), selfie, ...turns];
  if (activeChecks >= maxConcurrentChecks) return { code: 'FACE_VERIFICATION_UNAVAILABLE' };
  activeChecks++;
  try {
    return await new Promise((resolve) => {
      const child = execFile(python, [script, firstTurn, ...frames.map(frame => String(frame.length))], {
        timeout: 8000,
        maxBuffer: 16 * 1024,
        env: { OPENCV_IO_MAX_IMAGE_PIXELS: '33554432', OPENBLAS_NUM_THREADS: '1' },
      }, (error, stdout) => {
        const result = stdout.trim();
        if (!error && (workerResults.has(result) || (!enrolling && result === 'MATCH'))) {
          return resolve({ code: result });
        }
        if (!error && enrolling && result.startsWith('ENROLL ')) {
          const encoded = result.slice(7);
          const feature = Buffer.from(encoded, 'base64');
          if (feature.length === templateBytes && feature.toString('base64') === encoded) {
            return resolve({ code: 'ENROLL', template: feature });
          }
        }
        console.error('[face-verification] Worker failed', error?.code || error?.signal || 'UNKNOWN_RESULT');
        resolve({ code: 'FACE_VERIFICATION_UNAVAILABLE' });
      });
      // The process callback reports failures if the worker exits before reading stdin.
      child.stdin.on('error', () => {});
      for (const frame of frames) child.stdin.write(frame);
      child.stdin.end();
    });
  } finally {
    activeChecks--;
  }
}

module.exports = { verifyAttendanceFace };
