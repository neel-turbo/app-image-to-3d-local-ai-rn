import {dialMarks, orbitAdvice, turn, type ShotPose} from '../orbit';

const at = (heading: number, pitch = 0, session = 1): ShotPose => ({heading, pitch, session});

describe('turn', () => {
  it('is the signed shortest turn, across the 0/360 seam', () => {
    expect(turn(10, 40)).toBe(30);
    expect(turn(40, 10)).toBe(-30);
    expect(turn(350, 20)).toBe(30);
    expect(turn(20, 350)).toBe(-30);
    expect(turn(0, 180)).toBe(180);
  });
});

describe('orbitAdvice (angle-aware auto-capture)', () => {
  it('is always ready without motion sensors, so framing alone decides as before', () => {
    expect(orbitAdvice({pose: null, ring: 0, ringShots: [at(0)]})).toMatchObject({ready: true, kind: 'unknown'});
  });

  it('starts a ring anywhere, at the right height', () => {
    expect(orbitAdvice({pose: at(123, 0), ring: 0, ringShots: []})).toMatchObject({ready: true, kind: 'start'});
  });

  it('asks for the ring height first: level, from above, low', () => {
    expect(orbitAdvice({pose: at(0, -40), ring: 0, ringShots: []})).toMatchObject({ready: false, kind: 'tilt-up', message: 'Hold the phone level with the object'});
    expect(orbitAdvice({pose: at(0, 0), ring: 1, ringShots: []})).toMatchObject({ready: false, kind: 'tilt-down', message: /look down/});
    expect(orbitAdvice({pose: at(0, -35), ring: 1, ringShots: []}).ready).toBe(true);
    expect(orbitAdvice({pose: at(0, -5), ring: 2, ringShots: []})).toMatchObject({ready: false, kind: 'tilt-up', message: /Crouch/});
    expect(orbitAdvice({pose: at(0, 15), ring: 2, ringShots: []}).ready).toBe(true);
  });

  it('waits until the phone has moved about 30° from every photo on the ring', () => {
    const shots = [at(100), at(70)];
    expect(orbitAdvice({pose: at(60), ring: 0, ringShots: shots})).toMatchObject({ready: false, kind: 'keep-moving', moved: 10, message: 'Keep walking around the object · 10° of 30°'});
    expect(orbitAdvice({pose: at(42), ring: 0, ringShots: shots})).toMatchObject({ready: true, kind: 'good'});
    // Walking back to an earlier spot is not a new angle.
    expect(orbitAdvice({pose: at(95), ring: 0, ringShots: shots}).kind).toBe('keep-moving');
  });

  it('works either way round and across 0/360', () => {
    expect(orbitAdvice({pose: at(330), ring: 0, ringShots: [at(0)]}).ready).toBe(true);
    expect(orbitAdvice({pose: at(30), ring: 0, ringShots: [at(0)]}).ready).toBe(true);
    expect(orbitAdvice({pose: at(355), ring: 0, ringShots: [at(10)]}).ready).toBe(false);
  });

  it('warns when the phone jumped too far from the last photo (too little overlap)', () => {
    expect(orbitAdvice({pose: at(300), ring: 0, ringShots: [at(0)]})).toMatchObject({ready: false, kind: 'too-far'});
  });

  it("can't compare across a sensor restart, so it doesn't block", () => {
    expect(orbitAdvice({pose: at(0, 0, 2), ring: 0, ringShots: [at(0, 0, 1)]})).toMatchObject({ready: true, kind: 'unknown'});
  });
});

describe('dialMarks (top-down dial)', () => {
  it('puts photos where they were taken, walking right from the first one, with the next spot and a live marker', () => {
    // Walking right around the object turns the camera's heading down.
    const marks = dialMarks({pose: at(35), ringShots: [at(100), at(70)]})!;
    expect(marks.done).toEqual([0, 30]);
    expect(marks.next).toBe(60);
    expect(marks.you).toBe(65);
  });

  it('follows the user when they walk the other way', () => {
    const marks = dialMarks({pose: at(130), ringShots: [at(100), at(70), at(40)].map(s => ({...s, heading: 200 - s.heading}))})!;
    expect(marks.done).toEqual([0, 30, 60]);
    expect(marks.next).toBe(90);
  });

  it('has a start marker before the first photo, and nothing without sensors', () => {
    expect(dialMarks({pose: at(5), ringShots: []})).toEqual({done: [], next: 0, you: 0});
    expect(dialMarks({pose: null, ringShots: []})).toBeNull();
  });
});

describe('multiViewOrder (front, left, back, right for Hunyuan3D-2mv)', () => {
  const {multiViewOrder} = require('../orbit') as typeof import('../orbit');
  it('keeps the order when the user walked right (as asked) or there is no sensor', () => {
    expect(multiViewOrder([{pose: at(100)}, {pose: at(10)}, {pose: at(280)}, {pose: at(190)}])).toEqual([0, 1, 2, 3]);
    expect(multiViewOrder([{}, {}, {}, {}])).toEqual([0, 1, 2, 3]);
  });
  it('swaps the two sides when the user walked left', () => {
    expect(multiViewOrder([{pose: at(100)}, {pose: at(190)}, {pose: at(280)}, {pose: at(10)}])).toEqual([0, 3, 2, 1]);
  });
});
