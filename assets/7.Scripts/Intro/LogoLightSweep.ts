import {
    _decorator, Component, EffectAsset, Material, Sprite, Color,
    Tween, tween, Vec4,
} from 'cc';

const { ccclass, property } = _decorator;

@ccclass('LogoLightSweep')
export class LogoLightSweep extends Component {
    @property({ type: Sprite, tooltip: 'Sprite that receives the light-band effect.' })
    public targetSprite: Sprite | null = null;

    @property({ type: EffectAsset, tooltip: 'Effect asset used to initialize the runtime material.' })
    public effectAsset: EffectAsset | null = null;

    @property({ tooltip: 'Run the sweep automatically when the component starts.' })
    public playOnStart: boolean = true;

    @property({ tooltip: 'Loop continuously after each sweep.' })
    public loop: boolean = true;

    @property({ min: 0.01, tooltip: 'Seconds from outside the left edge to outside the right edge.' })
    public duration: number = 1.2;

    @property({ min: 0, tooltip: 'Pause before each sweep.' })
    public startPause: number = 0.25;

    @property({ min: 0, tooltip: 'Pause after each sweep.' })
    public endPause: number = 0.25;

    @property({ min: 0.01, range: [0.01, 1, 0.01], slide: true, tooltip: 'Width of the soft light band in normalized Sprite width.' })
    public bandWidth: number = 0.18;

    @property({ min: 0, range: [0, 1, 0.01], slide: true, tooltip: 'Strength of the yellow light added inside the band.' })
    public bandIntensity: number = 0.75;

    @property({ type: Color, tooltip: 'Soft yellow light color.' })
    public lightColor: Color = new Color(255, 244, 150, 255);

    private originalMaterial: Material | null = null;
    private runtimeMaterial: Material | null = null;
    private readonly sweep = { position: -0.2 };
    private hasStarted: boolean = false;

    protected onLoad(): void {
        if (!this.targetSprite) {
            this.targetSprite = this.getComponent(Sprite);
            if (!this.targetSprite) {
                console.error('[LogoLightSweep] Target Sprite is not assigned. Assign a targetSprite in the Inspector or attach a Sprite component to this node.');
                return;
            }
        }
        if (!this.effectAsset) {
            console.error('[LogoLightSweep] EffectAsset is not assigned. Assign LogoLightSweep.effect to effectAsset in the Inspector.');
            return;
        }
        if (this.runtimeMaterial) return;

        this.originalMaterial = this.targetSprite.customMaterial;
        this.runtimeMaterial = new Material();
        this.runtimeMaterial.initialize({ effectAsset: this.effectAsset });
        this.targetSprite.customMaterial = this.runtimeMaterial;
        this.ApplyMaterialProperties();
    }

    protected onEnable(): void {
        if (this.targetSprite && this.runtimeMaterial) {
            this.targetSprite.customMaterial = this.runtimeMaterial;
        }
        if (this.hasStarted && this.playOnStart) this.Play();
    }

    protected start(): void {
        this.hasStarted = true;
        if (this.playOnStart) this.Play();
    }

    protected onDisable(): void {
        this.Stop(false);
        if (this.targetSprite) this.targetSprite.customMaterial = this.originalMaterial;
    }

    protected onDestroy(): void {
        this.Stop(false);
        if (this.targetSprite) this.targetSprite.customMaterial = this.originalMaterial;
        this.runtimeMaterial?.destroy();
        this.runtimeMaterial = null;
    }

    public Play(): void {
        if (!this.targetSprite || !this.runtimeMaterial) return;

        this.Stop(false);
        this.sweep.position = -0.2;
        this.ApplyMaterialProperties();
        this.targetSprite.customMaterial = this.runtimeMaterial;

        tween(this.sweep)
            .delay(this.startPause)
            .to(this.duration, { position: 1.2 }, {
                easing: 'sineInOut',
                onUpdate: () => {
                    if (this.node.isValid) {
                        this.runtimeMaterial?.setProperty('sweepPosition', this.sweep.position);
                    }
                },
            })
            .delay(this.endPause)
            .call(() => {
                if (!this.node.isValid) return;
                if (this.loop) {
                    this.Play();
                } else {
                    this.sweep.position = -0.2;
                    this.runtimeMaterial?.setProperty('sweepPosition', this.sweep.position);
                }
            })
            .start();
    }

    public Stop(resetToLeft: boolean = true): void {
        Tween.stopAllByTarget(this.sweep);
        if (!resetToLeft) return;

        this.sweep.position = -0.2;
        this.runtimeMaterial?.setProperty('sweepPosition', this.sweep.position);
    }

    private ApplyMaterialProperties(): void {
        if (!this.runtimeMaterial) return;

        this.runtimeMaterial.setProperty('bandWidth', this.bandWidth);
        this.runtimeMaterial.setProperty('bandIntensity', this.bandIntensity);
        this.runtimeMaterial.setProperty('lightColor', new Vec4(
            this.lightColor.r / 255,
            this.lightColor.g / 255,
            this.lightColor.b / 255,
            this.lightColor.a / 255,
        ));
        this.runtimeMaterial.setProperty('sweepPosition', this.sweep.position);
    }
}
