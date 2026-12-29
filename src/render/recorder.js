// The recording canvas contains the projected snow and the weather layer only.
// The stream is created on demand, with no microphone or screen permissions.
(() => {
  function formats() {
    if (!window.MediaRecorder?.isTypeSupported || !HTMLCanvasElement.prototype.captureStream) return [];
    return [
      'video/mp4;codecs=avc1.42E02A',
      'video/mp4;codecs=avc1',
      'video/webm;codecs=vp8',
      'video/webm',
    ].filter((mime) => MediaRecorder.isTypeSupported(mime));
  }

  function download(chunks, mime) {
    const blob = new Blob(chunks, { type: mime });
    if (!blob.size) throw new Error('Empty recording');
    const link = document.createElement('a');
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    link.download = '雪地写字-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + ext;
    link.href = URL.createObjectURL(blob);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return ext === 'mp4' ? 'MP4' : 'WebM';
  }

  window.SnowRecorder = class SnowRecorder {
    static get supported() {
      return formats().length > 0;
    }
    constructor(surface, onDone, onError) {
      this.source = surface;
      const canvas = document.createElement('canvas');
      // H.264 encoders using 4:2:0 chroma need even dimensions.
      canvas.width = Math.max(2, surface.width & ~1);
      canvas.height = Math.max(2, surface.height & ~1);
      this.ctx = canvas.getContext('2d', { alpha: false });
      // Limit draws below rather than adding a second, unsynchronised timer.
      this.stream = canvas.captureStream();
      this.previous = -Infinity;
      for (const mimeType of formats()) {
        try {
          const recorder = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: 8000000 });
          recorder.start(1000);
          this.recorder = recorder;
          break;
        } catch {
          // A device can advertise a codec but reject this particular size.
        }
      }
      if (!this.recorder) {
        this.dispose();
        throw new Error('No compatible encoder');
      }
      const chunks = [];
      this.recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      this.recorder.onerror = onError;
      this.recorder.onstop = () => {
        if (!this.finishing) return onError();
        try {
          onDone(download(chunks, this.recorder.mimeType));
        } catch {
          onError();
        }
      };
    }
    draw(now) {
      if (now - this.previous < 31) return;
      this.previous = now;
      const ctx = this.ctx;
      const { width, height } = ctx.canvas;
      ctx.drawImage(this.source, 0, 0, width, height);
      // Reuse the weather clock's current sample so snowflakes match the preview.
      window.snowWeather?.draw(ctx, width, height);
    }
    finish() {
      this.finishing = true;
      this.recorder.stop();
    }
    dispose() {
      const rec = this.recorder;
      if (rec) {
        rec.onstop = rec.onerror = rec.ondataavailable = null;
        if (rec.state !== 'inactive') rec.stop();
        this.recorder = null;
      }
      for (const track of this.stream.getTracks()) track.stop();
      this.ctx.canvas.width = 0;
    }
  };
})();
