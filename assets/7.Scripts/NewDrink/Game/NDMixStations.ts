import { _decorator, Component, Node, tween, Vec3 } from 'cc';
import { NDStation } from './NDStation';
import { cubicOut, kill } from './NDTw';
import { px2world } from './NDKit';
const { ccclass, property } = _decorator;

/**
 * MixStations: một prefab chứa cả 4 trạm pha (Station_0..3, mỗi trạm có NDStation + RecipeCardView).
 * Gom logic chung của dãy trạm: danh sách trạm theo thứ tự trái→phải, trượt trạm vào từ mép trái (LoadMore gốc),
 * và tuỳ chọn bám theo mép dưới quầy (Counter) để dãy đĩa luôn nằm ngay dưới quầy dù tỉ lệ màn hình đổi.
 */
@ccclass('NDMixStations')
export class NDMixStations extends Component {
    @property({ type: [NDStation], tooltip: 'trạm theo thứ tự trái → phải; trống = tự lấy các con có NDStation' }) stations: NDStation[] = [];
    @property({ type: Node, tooltip: 'bám theo node này (vd Counter): giữ nguyên khoảng cách Y lúc dựng trong editor' }) followY: Node | null = null;
    @property slideMargin = 100;
    @property slideDuration = 0.6;
    @property slideStagger = 0.08;

    private offsetY = 0;
    private hasFollow = false;

    onLoad() {
        if (this.stations.length === 0) this.stations = this.node.children.map(c => c.getComponent(NDStation)).filter(s => !!s) as NDStation[];
        this.stations.sort((a, b) => a.node.position.x - b.node.position.x);
        if (this.followY && this.followY.parent === this.node.parent) {
            this.offsetY = this.node.position.y - this.followY.position.y;
            this.hasFollow = true;
        }
    }

    lateUpdate() {
        if (!this.hasFollow || !this.followY) return;
        const want = this.followY.position.y + this.offsetY;
        const p = this.node.position;
        if (Math.abs(p.y - want) > 1e-3) this.node.setPosition(p.x, want, p.z);
    }

    get count() { return this.stations.length; }
    at(i: number) { return this.stations[i]; }

    /** Trạm trượt từ ngoài mép trái (leftEdgeWorld − margin) vào vị trí hiện tại, OutCubic. */
    slide(i: number, leftEdgeWorld: number, delay = 0): number {
        const t = this.stations[i]?.node;
        if (!t) return 0;
        t.active = true;
        kill(t);
        const target = t.position.clone();
        const wp = t.getWorldPosition();
        const left = t.parent!.inverseTransformPoint(new Vec3(), new Vec3(leftEdgeWorld - px2world(this.slideMargin), wp.y, wp.z));
        t.setPosition(left.x, target.y, target.z);
        tween(t).delay(delay).to(this.slideDuration, { position: target }, { easing: cubicOut }).start();
        return delay + this.slideDuration;
    }
}
