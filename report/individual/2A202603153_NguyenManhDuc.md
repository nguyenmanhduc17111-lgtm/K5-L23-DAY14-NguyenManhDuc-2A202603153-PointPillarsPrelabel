# Báo cáo Day 14 — Nguyễn Mạnh Đức — 2A202603153


- Mã học viên dùng với `--student`: `153`
- `seed_tag` trong `frames_A.txt`: `393590736f`

## 1. Dự đoán trước sweep (bước 5b)

- Tham số tôi nghĩ giảm công sửa nhiều nhất: min_points
- Vì sao (nhìn ảnh BEV tập A: box thừa nhiều hay box sót nhiều?): Box thừa nhiều

## 2. Tập A: sửa tay và tune

| Cấu hình | Xóa | Thêm | Sửa | Chi phí |
|---|---:|---:|---:|---:|
| Gốc | 61 | 8 | 2 | 27.3 |
| `best_config.json` | 22 | 15 | 1 | 22.1 |

- Tham số đã đổi trong `best_config.json`: chỉ `score_thr` 0.1 → 0.4. `min_points` giữ 0; các tham số khác giữ mặc định.
- Kết quả leave-one-out (dán các dòng `scripts/pp_sweep.py` in ra):

  ```
  s01f44: cấu hình chọn {'score_thr': '0.4', 'min_points': '0'} → 9.8 (tốt nhất có thể 8.2)
  s02f19: cấu hình chọn {'score_thr': '0.4', 'min_points': '0'} → 8.1 (tốt nhất có thể 8.1)
  s03f40: cấu hình chọn {'score_thr': '0.1', 'min_points': '10'} → 10.3 (tốt nhất có thể 3.0)
  ```

- Cấu hình có ổn định trên từng frame không? Vì sao tôi vẫn chọn (hoặc không chọn) nó:
  - **Không hoàn toàn ổn định.** Khi bỏ s01f44 hoặc s02f19 ra, hai frame còn lại vẫn chọn `score_thr=0.4`; nhưng khi bỏ s03f40 ra, s01f44 + s02f19 lại chọn `score_thr=0.1, min_points=10` (gần như cấu hình gốc). Nghĩa là lợi ích của `score_thr=0.4` đến phần lớn từ **một frame** s03f40 (10.6 → 4.2), nơi có nhiều box thừa (32 box phải xóa).
  - Trên s01f44, cấu hình 0.4 còn **tệ hơn** gốc (8.2 → 9.8) vì lọc mất cả vật thật: số box phải thêm trên toàn tập A tăng từ 8 lên 15, mỗi box thêm tốn 1.0 so với 0.3 khi xóa.
  - `score_thr` là tham số nhạy: 0.3 → 24.2, 0.4 → 22.1, nhưng 0.5 → 30.5 (tệ hơn gốc) vì bắt đầu bỏ sót nhiều vật thật. Còn `min_points` hầu như không đổi kết quả (chênh tối đa 0.3).
  - Tôi **vẫn chọn** `score_thr=0.4` vì có tổng chi phí thấp nhất trên tập A (27.3 → 22.1) và 2/3 lần leave-one-out cũng chọn nó. Tuy vậy kết luận này dựa trên chỉ 3 frame và phụ thuộc mạnh vào s03f40, nên có thể không giữ được trên tập B; 0.4 lại nằm sát ngưỡng 0.5 nơi chi phí tăng vọt.

## 3. Trước/sau (bước 8)

![so sánh](../../d14_153/compare/s03f40.jpg)

- `scripts/pp_compare.py` báo giảm 19% công sửa trên tập A. (27.3 -> 22.1)
- Dự đoán ở mục 1 sai vì min_points chỉ lọc được những hộp có rất ít điểm LiDAR bên trong. Hộp thừa trong tập A của bạn lại nằm đè lên bụi cây, hàng rào, cột hoặc trùng với xe khác. Những vật đó có nhiều điểm, nên tăng min_points từ 0 lên 10 chỉ bớt được 1 hộp phải xóa (61 → 60). score_thr lọc theo độ tự tin của model, và model thường không tự tin với những hộp thừa này. Tăng score_thr lên 0.4 bớt được 39 hộp phải xóa (61 → 22). Cái giá phải trả là một số vật thật cũng bị lọc mất, nên số hộp phải thêm tăng 7 (8 → 15). Tiết kiệm được 39 × 0.3 = 11.7 nhưng tốn thêm 7 × 1.0 = 7.0, nên tổng chi phí vẫn giảm.


## 4. Tập B

Số đo từ `scripts/pp_prelabel.py --frames d14_153/frames_B.txt --config d14_153/best_config.json --gt d14_153/ref_B.json`:

| Xóa | Thêm | Sửa | Chi phí |
|---:|---:|---:|---:|
| 77 | 18 | 5 | 43.6 |

- Loại box tốn công sửa nhất ở tập B: car

## 5. Giới hạn

- Nêu ít nhất 2 giới hạn (ví dụ: chỉ 3 frame tune; model KITTI không có Truck/Bus; chi phí là công thức, chưa phải thời gian sửa thật): model label hay bị cao quá, không có truck, bus

## Công cụ đã dùng

- `tools/cvat-pointcolor.user.js`: userscript đổi màu hiển thị point cloud trên CVAT (theo độ cao/intensity) để dễ sửa nhãn. Không đổi tọa độ, không tạo box.
- Dùng AI (Claude) hỗ trợ chạy lệnh, viết công cụ trên.
