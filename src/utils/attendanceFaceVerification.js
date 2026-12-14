const { execFile } = require('node:child_process');
const path = require('node:path');

const verifierDir = path.resolve(__dirname, '../../face-verification');
const python = path.join(verifierDir, '.runtime/bin/python');
const script = path.join(verifierDir, 'verify.py');
const maxProfileBytes = 5 * 1024 * 1024;
const maxConcurrentChecks = 4;
const workerResults = new Set(['MATCH', 'INVALID_PROFILE', 'INVALID_PHOTO', 'FACE_NOT_FOUND', 'MULTIPLE_FACES', 'FACE_MISMATCH']);
let activeChecks = 0;

async function verifyAttendanceFace(profilePhoto, selfie) {
  if (!profilePhoto) return 'PROFILE_PHOTO_REQUIRED';
  const separator = profilePhoto.indexOf(',');
  if (separator < 0 || !/^data:image\/[\w.+-]+;base64$/i.test(profilePhoto.slice(0, separator))) {
    return 'INVALID_PROFILE';
  }
  const encoded = profilePhoto.slice(separator + 1);
  if (!encoded || encoded.length > Math.ceil(maxProfileBytes / 3) * 4) return 'INVALID_PROFILE';
  const profile = Buffer.from(encoded, 'base64');
  if (profile.length > maxProfileBytes || profile.toString('base64') !== encoded) return 'INVALID_PROFILE';

  if (activeChecks >= maxConcurrentChecks) return 'FACE_VERIFICATION_UNAVAILABLE';
  activeChecks++;
  try {
    return await new Promise((resolve) => {
      const child = execFile(python, [script, String(profile.length)], {
        timeout: 8000,
        maxBuffer: 16 * 1024,
        env: { OPENCV_IO_MAX_IMAGE_PIXELS: '33554432', OPENBLAS_NUM_THREADS: '1' },
      }, (error, stdout) => {
        const result = stdout.trim();
        if (error || !workerResults.has(result)) {
          console.error('[face-verification] Worker failed', error?.code || error?.signal || 'UNKNOWN_RESULT');
          resolve('FACE_VERIFICATION_UNAVAILABLE');
          return;
        }
        resolve(result);
      });
      // The process callback reports failures if the worker exits before reading stdin.
      child.stdin.on('error', () => {});
      child.stdin.write(profile);
      child.stdin.end(selfie);
    });
  } finally {
    activeChecks--;
  }
}

module.exports = { verifyAttendanceFace };
