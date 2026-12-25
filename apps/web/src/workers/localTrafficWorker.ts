import type { InferenceSession, Tensor } from 'onnxruntime-web';
import {
  decodeTrafficVehicles, isPrimaryVehicle, matchesYoloTensor, trafficLetterbox,
  YOLO_INPUT_SHAPE, YOLO_INPUT_SIZE, YOLO_OUTPUT_SHAPE
} from '../pipeline/detector/liveVehicles';
import { sweepCrop, fuseTrafficDetail, reviewCrops, type DetailCrop } from '../pipeline/detector/trafficDetail';
import { TrafficTrackingChannels } from './trafficTrackingChannels';
import { disposeInferenceResources } from '../services/inferenceResources';
import type { DetectorEvent, DetectorFrame, DetectorRequest } from '../pipeline/worker/detectorProtocol';
import { openTrafficSession } from './trafficInferenceSession';
const detailTurns = new Map<number | undefined, number>();

let runtime: Awaited<ReturnType<typeof openTrafficSession>> | null = null;
let initializing = false;
let working = false;
const tracking = new TrafficTrackingChannels();

const SIZE = YOLO_INPUT_SIZE;
let canvas: OffscreenCanvas | null = null;
let context: OffscreenCanvasRenderingContext2D | null = null;
let floatBuffer: Float32Array | null = null;

let reusableInput: Tensor | null = null;
let previousContentSize = '';

function send(event: DetectorEvent) { self.postMessage(event); }
function errorText(e: unknown) { return e instanceof Error ? e.message : String(e); }

async function initialize(message: Extract<DetectorRequest, { type: 'init' }>) {
  if (runtime || initializing) return;
  initializing = true;
  try {
    let lastNotified = 0;
    runtime = await openTrafficSession(message.modelPath, message.provider ?? 'auto',
      stage => send({ type: 'loading', stage }),
      (receivedBytes, totalBytes) => {
        // 1 MiB increments keep cross-thread telemetry light while exposing
        // genuine download activity instead of an endless spinner.
        if (receivedBytes - lastNotified >= 1024 * 1024 ||
            (totalBytes !== null && receivedBytes >= totalBytes)) {
          lastNotified = receivedBytes;
          send({ type: 'progress', receivedBytes, totalBytes });
        }
      },
      modelBytes => send({ type: 'cache-hit', modelBytes }));
    const { provider, startup, fallbackReason } = runtime;
    send({ type: 'ready', provider, startup, fallbackReason });
  } catch (error) {
    send({ type: 'error', requestId: -1, generation: -1, message: errorText(error) });
  } finally {
    initializing = false;
  }
}

function preprocess(bitmap: ImageBitmap, sourceWidth: number, sourceHeight: number, crop?: DetailCrop) {
  if (!canvas) {
    canvas = new OffscreenCanvas(SIZE, SIZE);
    context = canvas.getContext('2d', { willReadFrequently: true });
    floatBuffer = new Float32Array(3 * SIZE * SIZE);
  }
  if (!context || !floatBuffer || !runtime) throw new Error('Unable to initialize inference canvas');
  const transform = trafficLetterbox(crop?.width ?? sourceWidth, crop?.height ?? sourceHeight);
  const { left, top, width, height } = transform;
  // Only copy actual video pixels back to the CPU. Padding is constant.
  if(crop){
    const sx=bitmap.width/sourceWidth, sy=bitmap.height/sourceHeight;
    context.drawImage(bitmap,crop.x*sx,crop.y*sy,crop.width*sx,crop.height*sy,0,0,width,height);
  } else context.drawImage(bitmap, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  const area = SIZE * SIZE;
  const dest = floatBuffer;
  const contentSize = width + 'x' + height;
  if (contentSize !== previousContentSize) {
    dest.fill(114 / 255);
    previousContentSize = contentSize;
  }
  let src = 0;
  for (let row = 0; row < height; row++) {
    const rowStart = (top + row) * SIZE + left;
    for (let col = 0; col < width; col++, src += 4) {
      const pixel = rowStart + col;
      dest[pixel] = rgba[src] / 255;
      dest[area + pixel] = rgba[src + 1] / 255;
      dest[2 * area + pixel] = rgba[src + 2] / 255;
    }
  }
  reusableInput ??= new runtime.Tensor('float32', dest, YOLO_INPUT_SHAPE);
  return { tensor: reusableInput, transform };
}

async function handleFrame(message: DetectorFrame) {
  if (working || !runtime) {
    message.bitmap.close();
    send({ type: 'error', requestId: message.requestId, generation: message.generation, message: 'Detector is busy or uninitialized' });
    return;
  }
  working = true;
  const channel = tracking.get(message.streamId);
  const { session, provider } = runtime;
  const start = performance.now();
  let outputTensors: Awaited<ReturnType<InferenceSession['run']>> | null = null;
  try {
    const processed = preprocess(message.bitmap, message.sourceWidth, message.sourceHeight);
    const preprocessMs = performance.now() - start;
    const feeds = { [session.inputNames[0]]: processed.tensor };
    const modelStarted = performance.now();
    outputTensors = await session.run(feeds);
    let modelRunMs = performance.now() - modelStarted;
    const postprocessStarted = performance.now();
    const output = outputTensors;
    if (!tracking.isCurrent(message.streamId, channel)) {
      send({
        type: 'skipped', requestId: message.requestId, generation: message.generation
      });
      return;
    }
    const result = output[session.outputNames[0]];
    if (!matchesYoloTensor({ isTensor: true, type: result.type, shape: result.dims }, YOLO_OUTPUT_SHAPE) ||
        !(result.data instanceof Float32Array)) {
      throw new Error('The detector returned an incompatible output tensor.');
    }
    const scene = message.streamId === undefined ? 'mixed' : 'street';
    let candidates = decodeTrafficVehicles(result.data, processed.transform, !message.preview || !!message.tiled, scene);
    // A second pass is opt-in, or opportunistic on a fast GPU. Both passes
    // use the very same captured bitmap, preventing cross-time fusion.
    let crop = null;
    if (!message.preview && message.detail) {
      const turn = detailTurns.get(message.streamId) ?? 0;
      detailTurns.set(message.streamId, turn + 1);
      crop = sweepCrop(message.sourceWidth, message.sourceHeight, turn);
    }
    const crops = message.preview && message.tiled ? reviewCrops(message.sourceWidth, message.sourceHeight) : crop ? [crop] : [];
    for (const crop of crops) {
      if (!tracking.isCurrent(message.streamId, channel)) break;
      const first=candidates;
      disposeInferenceResources(null,outputTensors);
      outputTensors=null;
      try{
        const detail=preprocess(message.bitmap,message.sourceWidth,message.sourceHeight,crop);
        const started=performance.now();
        outputTensors=await session.run({[session.inputNames[0]]:detail.tensor});
        modelRunMs+=performance.now()-started;
        const tensor=outputTensors[session.outputNames[0]];
        if(!(tensor.data instanceof Float32Array)||!matchesYoloTensor({isTensor:true,type:tensor.type,shape:tensor.dims},YOLO_OUTPUT_SHAPE))
          throw new Error('Incompatible detail tensor');
        candidates=fuseTrafficDetail(first,decodeTrafficVehicles(tensor.data,detail.transform,true,scene),crop);
      }catch(error){
        if (message.tiled) throw error;
        // A failed optional pass must not discard the valid full-frame pass.
        console.warn('[YOLO11s] Detail pass unavailable',error);
        candidates=first;
      }
    }
    if(!tracking.isCurrent(message.streamId,channel)){
      send({type:'skipped',requestId:message.requestId,generation:message.generation});
      return;
    }
    const boxes = candidates.filter(isPrimaryVehicle);
    // Let motorcycle/bicycle detections bypass the car tracker's .45/.60
    // confidence gates. A separate, conservative two-wheeler tracker runs
    // only on class 1 and class 3, leaving all other vehicle paths unchanged.
    if (message.preview) {
      send({
        type: 'result', requestId: message.requestId, generation: message.generation, mediaTime: message.mediaTime,
        tracks: [], detections: boxes, detectionCount: boxes.length, provider, preprocessMs, modelRunMs,
        postprocessMs: performance.now() - postprocessStarted, inferenceMs: performance.now() - start
      });
      return;
    }
    const tracks = channel.update(candidates, message.mediaTime);
    send({
      type: 'result', requestId: message.requestId, generation: message.generation,
      mediaTime: message.mediaTime, tracks,
      detectionCount: boxes.length, candidates,
      ...(message.diagnostics ? { detections: boxes } : {}),
      provider, preprocessMs, modelRunMs, postprocessMs: Math.max(0, performance.now() - postprocessStarted - Math.max(0, modelRunMs - (postprocessStarted - modelStarted))),
      inferenceMs: performance.now() - start
    });
  } catch (e) {
    send({
      type: 'error', requestId: message.requestId, generation: message.generation,
      message: errorText(e)
    });
  } finally {
    // ONNX Runtime may own GPU buffers for each output tensor. Release the
    // output only after decoding it. The CPU input buffer and tensor
    // remain owned by this single-flight worker and are reused.
    disposeInferenceResources(null, outputTensors, error => {
      console.warn('[YOLO11s] Failed to release inference tensor:', error);
    });
    message.bitmap.close();
    working = false;
  }
}

self.onmessage = (event: MessageEvent<DetectorRequest>) => {
  const message = event.data;
  if (message.type === 'reset') {
    tracking.reset(message.streamId);
  } else if (message.type === 'init') {
    void initialize(message);
  } else {
    void handleFrame(message);
  }
};
