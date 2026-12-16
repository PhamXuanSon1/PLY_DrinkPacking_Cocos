import {
    _decorator, Component, EffectAsset, Material, Sprite, Color,
    Node, Tween, tween, UITransform, Vec4,
} from 'cc';
import type { IntroLogo } from './IntroLogo';
import type { Game } from '../NewDrink/Game/Game';

const { ccclass, property } = _decorator;

@ccclass('LogoLightSweep')
export class LogoLightSweep extends Component {
    @property({ type: Sprite, tooltip: 'Sprite được áp dụng hiệu ứng quét sáng.' })
    public targetSprite: Sprite | null = null;

    @property({ type: EffectAsset, tooltip: 'Tài nguyên hiệu ứng dùng để khởi tạo vật liệu khi chạy.' })
    public effectAsset: EffectAsset | null = null;

    @property({ type: Node, tooltip: 'Node có IntroLogo. Chờ intro kết thúc rồi mới quét sáng.' })
    public introNode: Node | null = null;

    @property({ type: Node, tooltip: 'Node có Game. Chờ banner festival fade xong rồi mới quét sáng.' })
    public gameNode: Node | null = null;

    @property({ tooltip: 'Tự động chạy hiệu ứng quét sáng khi thành phần khởi động.' })
    public playOnStart: boolean = true;

    @property({ tooltip: 'Lặp lại liên tục sau mỗi lần quét sáng.' })
    public loop: boolean = true;

    @property({ min: 0.01, tooltip: 'Thời gian quét từ ngoài mép trái đến ngoài mép phải, tính bằng giây.' })
    public duration: number = 0.9;

    @property({ min: 0, tooltip: 'Thời gian chờ trước mỗi lần quét sáng, tính bằng giây.' })
    public startPause: number = 0.15;

    @property({ min: 0, tooltip: 'Thời gian chờ sau mỗi lần quét sáng, tính bằng giây.' })
    public endPause: number = 2;

    @property({ min: 0.01, range: [0.01, 1, 0.01], slide: true, tooltip: 'Độ rộng của vệt sáng theo tỷ lệ chiều rộng Sprite.' })
    public bandWidth: number = 0.18;

    @property({ min: 0, range: [0, 1, 0.01], slide: true, tooltip: 'Cường độ ánh sáng, giữ chi tiết và màu gốc của logo.' })
    public bandIntensity: number = 0.75;

    @property({ range: [-45, 45, 1], slide: true, tooltip: 'Góc nghiêng của vệt sáng so với phương thẳng đứng.' })
    public bandAngle: number = 12;

    @property({ range: [0.05, 1, 0.01], slide: true, tooltip: 'Độ mềm của hai mép vệt sáng.' })
    public bandSoftness: number = 0.7;

    @property({ type: Color, tooltip: 'Màu ánh sáng trắng ấm.' })
    public lightColor: Color = new Color(255, 250, 235, 255);

    private originalMaterial: Material | null = null;
    private runtimeMaterial: Material | null = null;
    private readonly sweep = { position: -0.2 };
    private hasStarted: boolean = false;
    private game: Game | null = null;
    private targetTransform: UITransform | null = null;
    private readonly uvX = new Vec4();
    private readonly uvY = new Vec4();
    private readonly cachedUV: number[] = [];
    private sweepMargin: number = 0.2;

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
        this.targetTransform = this.targetSprite.getComponent(UITransform);
        this.introNode?.on('intro-logo-started', this.OnIntroStarted, this);
        this.introNode?.on('intro-logo-finished', this.OnIntroFinished, this);
        this.ApplyMaterialProperties();
    }

    protected onEnable(): void {
        if (this.targetSprite && this.runtimeMaterial) {
            this.targetSprite.customMaterial = this.runtimeMaterial;
        }
        if (this.hasStarted && this.playOnStart) this.Play();
    }

    protected start(): void {
        this.game = this.gameNode?.getComponent('Game') as Game | null;
        this.gameNode?.on('festival-banner-queued', this.OnIntroStarted, this);
        this.gameNode?.on('festival-banner-finished', this.OnIntroFinished, this);
        this.hasStarted = true;
        if (this.playOnStart) this.Play();
    }

    protected onDisable(): void {
        this.Stop();
        this.RestoreMaterial();
    }

    protected onDestroy(): void {
        this.Stop(false);
        this.introNode?.off('intro-logo-started', this.OnIntroStarted, this);
        this.introNode?.off('intro-logo-finished', this.OnIntroFinished, this);
        this.gameNode?.off('festival-banner-queued', this.OnIntroStarted, this);
        this.gameNode?.off('festival-banner-finished', this.OnIntroFinished, this);
        this.RestoreMaterial();
        this.runtimeMaterial?.destroy();
        this.runtimeMaterial = null;
    }

    public Play(): void {
        if (!this.enabledInHierarchy || !this.targetSprite?.isValid || !this.runtimeMaterial || this.IsWaitingForIntro() || this.game?.bannerBusy) return;

        this.Stop(false);
        this.ApplyMaterialProperties();
        this.sweep.position = -this.sweepMargin;
        this.runtimeMaterial.setProperty('sweepPosition', this.sweep.position);
        this.targetSprite.customMaterial = this.runtimeMaterial;

        tween(this.sweep)
            .delay(Math.max(0, this.startPause))
            .to(Math.max(0.01, this.duration), { position: 1 + this.sweepMargin }, {
                easing: 'sineInOut',
                onUpdate: () => {
                    if (this.node.isValid) {
                        this.runtimeMaterial?.setProperty('sweepPosition', this.sweep.position);
                    }
                },
            })
            .delay(Math.max(0, this.endPause))
            .call(() => {
                if (!this.node.isValid) return;
                if (this.loop) {
                    this.Play();
                } else {
                    this.Stop();
                }
            })
            .start();
    }

    public Stop(resetToLeft: boolean = true): void {
        Tween.stopAllByTarget(this.sweep);
        if (!resetToLeft) return;

        this.sweep.position = -this.sweepMargin;
        this.runtimeMaterial?.setProperty('sweepPosition', this.sweep.position);
    }

    private ApplyMaterialProperties(): void {
        if (!this.runtimeMaterial) return;

        this.runtimeMaterial.setProperty('bandWidth', this.bandWidth);
        this.runtimeMaterial.setProperty('bandIntensity', this.bandIntensity);
        const tilt = Math.tan(this.bandAngle * Math.PI / 180)
            * (this.targetTransform?.height ?? 1) / Math.max(1, this.targetTransform?.width ?? 1);
        this.sweepMargin = this.bandWidth * 0.5 + Math.abs(tilt) * 0.5 + 0.02;
        this.runtimeMaterial.setProperty('bandTilt', tilt);
        this.runtimeMaterial.setProperty('bandSoftness', this.bandSoftness);
        this.runtimeMaterial.setProperty('lightColor', new Vec4(
            this.lightColor.r / 255,
            this.lightColor.g / 255,
            this.lightColor.b / 255,
            this.lightColor.a / 255,
        ));
        this.runtimeMaterial.setProperty('sweepPosition', this.sweep.position);
        this.SyncSpriteUV();
    }

    protected lateUpdate(): void {
        // Dynamic atlas packing can change the SpriteFrame UVs after onLoad.
        this.SyncSpriteUV();
    }

    private SyncSpriteUV(): void {
        const uv = this.targetSprite?.spriteFrame?.uv;
        if (!uv || !this.runtimeMaterial) return;
        let changed = false;
        for (let i = 0; i < 8; i++) {
            if (this.cachedUV[i] !== uv[i]) changed = true;
            this.cachedUV[i] = uv[i];
        }
        if (!changed) return;
        // Invert the actual quad basis: handles trimmed, packed and rotated frames.
        const ax = uv[2] - uv[0], ay = uv[3] - uv[1];
        const bx = uv[4] - uv[0], by = uv[5] - uv[1];
        const determinant = ax * by - ay * bx;
        if (Math.abs(determinant) < 1e-10) return;
        this.uvX.set(by / determinant, -bx / determinant,
            (bx * uv[1] - by * uv[0]) / determinant, 0);
        this.uvY.set(-ay / determinant, ax / determinant,
            (ay * uv[0] - ax * uv[1]) / determinant, 0);
        this.runtimeMaterial.setProperty('uvTransformX', this.uvX);
        this.runtimeMaterial.setProperty('uvTransformY', this.uvY);
    }

    private IsWaitingForIntro(): boolean {
        const intro = this.introNode?.getComponent('IntroLogo') as IntroLogo | null;
        return !!intro?.enabledInHierarchy && (intro.IsPlaying || (intro.playOnStart && !intro.HasFinished));
    }

    private OnIntroStarted(): void {
        this.Stop();
    }

    private OnIntroFinished(): void {
        if (this.playOnStart && this.enabledInHierarchy && this.hasStarted) this.Play();
    }

    private RestoreMaterial(): void {
        if (this.targetSprite?.isValid && this.targetSprite.customMaterial === this.runtimeMaterial) {
            this.targetSprite.customMaterial = this.originalMaterial;
        }
    }
}
