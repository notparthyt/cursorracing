import * as THREE from 'three';
import type { RaceStatus } from '@/types/f1';

type PitGateStatus = NonNullable<NonNullable<RaceStatus['pitStop']>['boxInteraction']>;

const GATE_COLORS: Record<PitGateStatus['gateState'], number> = {
  yellow: 0xffd24a,
  purple: 0xc974ff,
  red: 0xff4b53,
};

const GATE_LABELS: Record<PitGateStatus['gateState'], string> = {
  yellow: 'AVERAGE PIT STOP',
  purple: 'OPTIMAL PIT STOP',
  red: 'GATE MISSED',
};

export class PitTurnInGateView {
  readonly group = new THREE.Group();

  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private readonly panel: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial>;
  private readonly frame: THREE.LineSegments;
  private readonly frameMaterial: THREE.LineBasicMaterial;
  private renderedLabel = '';

  constructor() {
    this.canvas.width = 768;
    this.canvas.height = 832;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.panel = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 2.6),
      new THREE.MeshPhysicalMaterial({
        map: this.texture,
        color: 0xffffff,
        emissive: 0xc974ff,
        emissiveIntensity: 1.1,
        transparent: true,
        opacity: 0.64,
        roughness: 0.22,
        metalness: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.panel.position.y = 1.3;
    this.panel.renderOrder = 12;
    this.frameMaterial = new THREE.LineBasicMaterial({ color: GATE_COLORS.purple, transparent: true, opacity: 0.95 });
    this.frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(this.panel.geometry),
      this.frameMaterial,
    );
    this.frame.position.copy(this.panel.position);
    this.frame.renderOrder = 13;
    this.group.name = 'PitStopTurnInGate';
    this.group.add(this.panel, this.frame);
    this.group.visible = false;
  }

  update(status: PitGateStatus | undefined): void {
    if (!status?.visible) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    this.group.position.set(...status.position);
    this.group.rotation.y = status.yawRad;
    this.group.scale.x = status.widthM;
    const color = GATE_COLORS[status.gateState];
    this.panel.material.emissive.setHex(color);
    this.frameMaterial.color.setHex(color);

    const label = `${status.gateState}:${status.assistReady}`;
    if (label !== this.renderedLabel) {
      this.renderedLabel = label;
      this.drawLabel(status.gateState, status.assistReady);
    }
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.panel.geometry.dispose();
    this.panel.material.dispose();
    this.frame.geometry.dispose();
    this.frameMaterial.dispose();
    this.texture.dispose();
  }

  private drawLabel(state: PitGateStatus['gateState'], assistReady: boolean): void {
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Pit turn-in gate label canvas is unavailable');
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.fillStyle = state === 'purple' ? 'rgba(58, 22, 85, 0.78)' : state === 'yellow' ? 'rgba(68, 48, 8, 0.82)' : 'rgba(72, 18, 24, 0.82)';
    context.fillRect(0, 0, this.canvas.width, this.canvas.height);
    context.strokeStyle = '#ffffff';
    context.lineWidth = 8;
    context.strokeRect(8, 8, this.canvas.width - 16, this.canvas.height - 16);
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#ffffff';
    context.font = 'bold 64px sans-serif';
    context.fillText('YOUR BOX HERE', this.canvas.width / 2, 190);
    context.font = 'bold 46px sans-serif';
    context.fillText(GATE_LABELS[state], this.canvas.width / 2, 414);
    context.font = 'bold 34px sans-serif';
    context.fillText(assistReady ? 'PRESS B TO TURN IN' : 'PIT TURN-IN GATE', this.canvas.width / 2, 640);
    this.texture.needsUpdate = true;
  }
}
