/** Synthesized four-stroke inline-four engine. No third-party recordings are required. */
export class BikeAudio {
  private context: AudioContext;
  private oscillators: OscillatorNode[] = [];
  private output: GainNode;
  private filter: BiquadFilterNode;
  constructor() {
    this.context = new AudioContext();
    const c = this.context;
    this.output = c.createGain(); this.output.gain.value = 0;
    this.filter = c.createBiquadFilter(); this.filter.type = "lowpass"; this.filter.frequency.value = 1100;
    this.filter.connect(this.output); this.output.connect(c.destination);
    for (let i = 1; i <= 5; i++) {
      const osc = c.createOscillator(), gain = c.createGain();
      osc.type = i === 1 ? "triangle" : "sawtooth";
      gain.gain.value = 0.22 / (i * i);
      osc.connect(gain); gain.connect(this.filter); osc.start(); this.oscillators.push(osc);
    }
  }
  update(rpm: number, speedKmh: number) {
    const t = this.context.currentTime, hz = Math.max(70, rpm / 30);
    this.oscillators.forEach((o, i) => o.frequency.setTargetAtTime(hz * (i + 1), t, 0.035));
    this.filter.frequency.setTargetAtTime(Math.min(6500, 500 + rpm * 0.28), t, 0.08);
    this.output.gain.setTargetAtTime(0.12 + Math.min(0.16, speedKmh / 1800), t, 0.08);
  }
  dispose() {
    for (const o of this.oscillators) o.stop();
    void this.context.close();
  }
}
