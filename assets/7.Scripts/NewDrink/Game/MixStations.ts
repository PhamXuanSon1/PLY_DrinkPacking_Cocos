import { _decorator, Component, Node, tween, Vec3 } from 'cc';
import { Station } from './Station';
import { cubicOut, kill } from './Tw';
import { px2world } from './Kit';
const { ccclass, property } = _decorator;

/**
 * MixStations: một prefab chứa cả 4 trạm pha (Station_0..3, mỗi trạm có Station + RecipeCardView).
 * Gom logic chung của dãy trạm: danh sách trạm theo thứ tự trái→phải, trượt trạm vào từ mép trái (LoadMore gốc),
 * và tuỳ chọn bám theo mép dưới quầy (Counter) để dãy đĩa luôn nằm ngay dưới quầy dù tỉ lệ màn hình đổi.
 * Vị trí trong scene: node MixStations con của Board. Board đọc `stations` và gọi slide() khi LoadMore.
 */
@ccclass('MixStations')
export class MixStations extends Component {
    @property({ type: [Station], tooltip: 'Trạm theo thứ tự trái → phải; trống = tự lấy các con có Station (luôn sắp lại theo X)' }) stations: Station[] = [];
    @property({ type: Node, tooltip: 'Bám theo node này (vd Counter): giữ nguyên khoảng cách Y lúc dựng trong editor; phải cùng node cha' }) followY: Node | null = null;
    @property({ tooltip: 'Trạm bắt đầu trượt từ ngoài mép trái màn hình thêm bấy nhiêu (px Board)' }) slideMargin = 100;
    @property({ tooltip: 'Thời gian một trạm trượt vào (giây, OutCubic)' }) slideDuration = 0.6;
    @property({ tooltip: 'Độ trễ giữa các trạm khi trượt vào lần lượt (giây)' }) slideStagger = 0.08;

    /** Khoảng cách Y (local) giữa dãy trạm và followY, chụp lúc onLoad. */
    private offsetY = 0;
    private hasFollow = false;

    /** Lấy danh sách trạm (nếu trống), sắp trái → phải, và ghi lại khoảng cách Y tới followY (chỉ khi cùng cha). */
    onLoad() {
        if (this.stations.length === 0) this.stations = this.node.children.map(c => c.getComponent(Station)).filter(s => !!s) as Station[];
        this.stations.sort((a, b) => a.node.position.x - b.node.position.x);
        if (this.followY && this.followY.parent === this.node.parent) {
            this.offsetY = this.node.position.y - this.followY.position.y;
            this.hasFollow = true;
        }
    }

    /** Mỗi frame giữ Y = followY.y + offsetY (quầy có thể bị Widget/responsive dời sau onLoad). */
    lateUpdate() {
        if (!this.hasFollow || !this.followY) return;
        const want = this.followY.position.y + this.offsetY;
        const p = this.node.position;
        if (Math.abs(p.y - want) > 1e-3) this.node.setPosition(p.x, want, p.z);
    }

    get count() { return this.stations.length; }
    at(i: number) { return this.stations[i]; }

    /**
     * Trạm trượt từ ngoài mép trái (leftEdgeWorld − margin) vào vị trí hiện tại, OutCubic.
     * Trả về thời điểm kết thúc (delay + slideDuration, giây) để Board biết khi nào xong.
     */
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
