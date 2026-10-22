import React from 'react';
import {Text} from 'react-native';
import {render} from '@testing-library/react-native';
import {
  __setVisionForTests,
  boundingRect,
  bufferToUpright,
  createFakeSegmenter,
  createSubjectSegmenter,
  fakeLiveObject,
  getVision,
  normalizeRect,
  uprightToBuffer,
  useObjectDetectorOutput,
  type ThreeDVision,
} from '..';

afterEach(() => __setVisionForTests(undefined));

describe('geometry (JS twin of the Kotlin mapping)', () => {
  it.each([0, 90, 180, 270, -90, 450])('upright <-> buffer round-trips for rotation %p', rotation => {
    for (const [x, y] of [
      [0, 0],
      [639, 0],
      [100, 300],
      [639, 479],
    ] as const) {
      const up = bufferToUpright(x, y, rotation, 640, 480);
      expect(uprightToBuffer(up.x, up.y, rotation, 640, 480)).toEqual({x, y});
    }
  });

  it('rotation 90: the buffer top-left becomes the upright top-right', () => {
    // A 640x480 sensor buffer rotated 90° clockwise is a 480x640 portrait image.
    expect(bufferToUpright(0, 0, 90, 640, 480)).toEqual({x: 480, y: 0});
    expect(uprightToBuffer(480, 0, 90, 640, 480)).toEqual({x: 0, y: 0});
    expect(uprightToBuffer(0, 0, 90, 640, 480)).toEqual({x: 0, y: 480});
  });

  it('bounding and normalising rects', () => {
    expect(boundingRect([{x: 10, y: 50}, {x: 30, y: 20}, {x: NaN, y: 1}])).toEqual({x: 10, y: 20, width: 20, height: 30});
    expect(boundingRect([])).toBeNull();
    const r = normalizeRect({x: -10, y: 20, width: 60, height: 40}, 100, 200)!;
    expect(r.x).toBe(0);
    expect(r.y).toBeCloseTo(0.1);
    expect(r.width).toBeCloseTo(0.5); // clipped at the left edge
    expect(r.height).toBeCloseTo(0.2);
    expect(normalizeRect({x: 200, y: 0, width: 10, height: 10}, 100, 100)).toBeNull(); // off screen
    expect(normalizeRect({x: 0, y: 0, width: 10, height: 10}, 0, 100)).toBeNull();
  });
});

describe('module access', () => {
  it('is null where the Nitro module is not linked (Jest / old shell binary)', () => {
    expect(getVision()).toBeNull();
    expect(createSubjectSegmenter()).toBeNull();
  });

  it('wraps segmentSubject with a sensible default mask size', async () => {
    const segmentSubject = jest.fn(async () => ({engine: 'mlkit', found: true, width: 1536, height: 1152, hintX: 0, hintY: 0, hintWidth: 0, hintHeight: 0, ms: 80, error: ''}));
    const vision = {subjectEngine: 'mlkit', hasObjectDetectorOutput: true, segmentSubject} as unknown as ThreeDVision;
    const seg = createSubjectSegmenter(vision)!;
    expect(seg.engine).toBe('mlkit');
    await expect(seg.segment('/p.jpg', '/p.mask.png')).resolves.toMatchObject({found: true});
    expect(segmentSubject).toHaveBeenCalledWith('/p.jpg', '/p.mask.png', 1536);
  });
});

describe('useObjectDetectorOutput', () => {
  function Probe(props: {enabled: boolean; onObjects: jest.Mock; onError?: jest.Mock; onOutput: (o: unknown) => void}) {
    const output = useObjectDetectorOutput({enabled: props.enabled, onObjects: props.onObjects, onError: props.onError});
    props.onOutput(output);
    return <Text>probe</Text>;
  }

  it('returns null without the native module or when disabled (iOS uses salient-object output)', async () => {
    const outputs: unknown[] = [];
    await render(<Probe enabled onObjects={jest.fn()} onOutput={o => outputs.push(o)} />);
    expect(outputs.at(-1)).toBeNull();
  });

  it('creates the Android output once and forwards detections to the latest callback', async () => {
    let captured: {onObjects: (o: unknown[]) => void; maxFps: number} | undefined;
    const dispose = jest.fn();
    const vision = {
      subjectEngine: 'mlkit',
      hasObjectDetectorOutput: true,
      createObjectDetectorOutput: jest.fn(options => {
        captured = options;
        return {dispose};
      }),
    } as unknown as ThreeDVision;
    __setVisionForTests(vision);
    const first = jest.fn();
    const second = jest.fn();
    const outputs: unknown[] = [];
    const screen = await render(<Probe enabled onObjects={first} onOutput={o => outputs.push(o)} />);
    await screen.rerender(<Probe enabled onObjects={second} onOutput={o => outputs.push(o)} />);
    expect(vision.createObjectDetectorOutput).toHaveBeenCalledTimes(1);
    expect(captured!.maxFps).toBe(8);
    captured!.onObjects([fakeLiveObject(0.2, 0.2, 0.4, 0.4)]);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith([expect.objectContaining({trackingId: 1})]);
    expect(outputs.at(-1)).toEqual({dispose});
    await screen.unmount();
    expect(dispose).toHaveBeenCalled();
  });

  it('reports a creation failure instead of crashing the camera screen', async () => {
    __setVisionForTests({
      subjectEngine: 'apple-vision',
      hasObjectDetectorOutput: true,
      createObjectDetectorOutput: () => {
        throw new Error('Android-only');
      },
    } as unknown as ThreeDVision);
    const onError = jest.fn();
    const outputs: unknown[] = [];
    await render(<Probe enabled onObjects={jest.fn()} onError={onError} onOutput={o => outputs.push(o)} />);
    expect(outputs.at(-1)).toBeNull();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({message: 'Android-only'}));
  });
});

describe('fake segmenter', () => {
  it('is driven by file names', async () => {
    const seg = createFakeSegmenter();
    await expect(seg.segment('/a.jpg', '/a.mask.png')).resolves.toMatchObject({found: true, error: ''});
    await expect(seg.segment('/no-object.jpg', '/m.png')).resolves.toMatchObject({found: false, error: ''});
    await expect(seg.segment('/seg-error.jpg', '/m.png')).resolves.toMatchObject({found: false, error: expect.stringMatching(/fake/)});
  });
});
