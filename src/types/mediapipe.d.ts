// Minimal ambient types for MediaPipe Hands loaded via CDN.
// We only type the surface we actually use.

declare global {
  type HandLandmark = { x: number; y: number; z: number };
  type Handedness = { label: 'Left' | 'Right'; score: number; index: number };

  interface HandsResults {
    multiHandLandmarks?: HandLandmark[][];
    multiHandedness?: Handedness[];
    image?: HTMLVideoElement | HTMLCanvasElement;
  }

  interface HandsOptions {
    maxNumHands?: number;
    modelComplexity?: 0 | 1;
    minDetectionConfidence?: number;
    minTrackingConfidence?: number;
    selfieMode?: boolean;
  }

  interface HandsConstructorConfig {
    locateFile: (file: string) => string;
  }

  class Hands {
    constructor(config: HandsConstructorConfig);
    setOptions(opts: HandsOptions): void;
    onResults(cb: (results: HandsResults) => void): void;
    send(input: { image: HTMLVideoElement | HTMLCanvasElement }): Promise<void>;
    close(): Promise<void>;
  }

  // Loaded from camera_utils.js but not actually used in our pipeline.
  // Declared so TS doesn't complain if any reference slips in.
  class Camera {
    constructor(video: HTMLVideoElement, opts: any);
    start(): void;
    stop(): void;
  }

  // iOS Safari-specific PWA detection.
  interface Navigator {
    standalone?: boolean;
  }
}

export {};
