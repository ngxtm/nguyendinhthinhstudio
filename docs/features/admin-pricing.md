# Quản lý bảng giá

Admin mở **Bảng giá** tại `/admin/pricing` để chỉnh giá của 35 gói thuộc 7 nhóm gồm Cá nhân, Cặp đôi, Gia đình, Wedding, Video, Team & Ekip và Thuê studio.

- Nhập số tiền đầy đủ bằng VNĐ, ví dụ `3500000` hoặc `3.500.000`. Giá phải là số nguyên từ 1 đến 999.999.999 đồng. Đơn vị theo người của các gói Gia đình và Team được giữ nguyên.
- Bấm **Ngừng bán** bên cạnh từng gói để chuẩn bị ẩn gói đó. Bấm **Mở bán lại** để khôi phục gói với giá đã giữ lại. Bạn có thể sửa giá trước khi mở bán.
- **Lưu nháp** lưu giá và trạng thái bán của nhóm đang chọn để tiếp tục chỉnh sửa sau. Khách truy cập vẫn thấy bản đã xuất bản.
- **Xuất bản giá** lưu và công khai toàn bộ giá và trạng thái bán đang chỉnh sửa trong nhóm đang chọn. Không bắt buộc lưu nháp trước. Các nhóm khác không bị ảnh hưởng.
- **Hủy thay đổi** đưa các ô nhập về bản nháp được lưu gần nhất.
- Khi có phiên khác lưu trước, admin phải tải lại bảng giá. Thay đổi đang nhập được giữ khi lưu thất bại.
- Nút **Xem bảng giá** mở trang công khai, chỉ hiển thị giá đã xuất bản.
- Trên trang công khai, gói ngừng bán được ẩn hoàn toàn, gồm giá, nội dung và nút liên hệ. Nhóm Premium/Standard không còn gói nào cũng được ẩn. Trên máy tính, nếu còn một gói thì thẻ giá được căn giữa, hai gói chia hai cột. Trên điện thoại, các thẻ xếp một cột. Khi tất cả các gói ngừng bán, trang hiển thị thông báo tạm ngừng mở bán và nút **Liên hệ tư vấn**.

## Thuê studio

Trong **Bảng giá → Thuê studio**, mỗi gói có hai ô giá. Bảng dưới đây ghi giá khởi tạo tại `/bang-gia/thue-studio`.

| Gói          | 2 giờ đầu | Mỗi giờ tiếp theo |
| ------------ | --------: | ----------------: |
| Phông vô cực | 750.000 ₫ |         350.000 ₫ |
| Phông giấy   | 350.000 ₫ |         150.000 ₫ |
| Phòng Makeup | 150.000 ₫ |          70.000 ₫ |

Ví dụ, thuê Phòng Makeup 3 giờ theo giá khởi tạo hết 220.000 ₫. Chọn **Lưu nháp** để giữ riêng giá đang sửa. Chọn **Xuất bản giá** để áp dụng cả hai mức giá và trạng thái bán của từng gói trong nhóm. **Ngừng bán** ẩn toàn bộ gói sau khi xuất bản. **Mở bán lại** giữ hai mức giá đã lưu.

Phòng Makeup có nút **Liên hệ thuê phòng** dẫn đến `/lien-he#ho-tro-nhanh`. Bàn makeup vẫn là tiện ích khi thuê studio chụp ảnh. Khi chỉ cho thuê Phòng Makeup, trang ẩn phần không gian chụp, tiện ích và thiết bị thuê thêm của studio. Giá thuê thêm máy lạnh là 400.000 ₫/giờ. Đèn LED, phụ kiện và trang phục cần liên hệ báo giá riêng.

Trang hỗ trợ tiếng Việt, Anh, Nga, Trung giản thể và Trung phồn thể. Khi đổi ngôn ngữ, khách vẫn ở cùng URL và thấy cùng số tiền bằng VNĐ.

Admin quản lý giá và trạng thái bán của ba gói thuê. Tiện ích và phụ phí thuê thêm của studio lấy từ nội dung cố định trên trang.

## Lưu trữ và triển khai

Mỗi nhóm dùng một bản ghi trong bảng `SiteSettings`, với key `pricing.<category>`. Bản ghi chứa giá nháp/công khai, danh sách ID gói ẩn `draftHiddenPackageIds`/`publishedHiddenPackageIds`, thời điểm lưu/xuất bản và revision. Ghi có điều kiện trên giá trị bản ghi ngăn các phiên ghi đè nhau. Endpoint cấu hình tổng quát không được phép ghi vào các key này.

Riêng việc thêm Phòng Makeup không cần migration hay seed. Trước lần lưu đầu tiên, giá lấy từ `packages/types/pricing-catalog.json`. Khi đọc bản ghi `pricing.thue-studio` cũ có đủ bốn giá phông và thiếu cả hai giá phòng, backend bổ sung hai giá phòng mặc định trong bộ nhớ. Gói mới hiển thị mặc định. Các gói đã ẩn vẫn ẩn. Backend xử lý bản nháp và bản công khai độc lập, giữ nguyên giá cũ, revision và thời điểm lưu. Thao tác đọc không ghi lại dữ liệu. Thiếu riêng một mức giá phòng hoặc bất kỳ giá phông nào vẫn là lỗi.

Bản ghi cũ chưa có danh sách gói ẩn được hiểu là tất cả gói đang bán. Client cũ chỉ gửi giá sẽ giữ danh sách ẩn của bản nháp gần nhất. Danh sách ẩn có dữ liệu sai bị từ chối, không tự mở bán lại gói.

Triển khai backend trước frontend, dùng cùng phiên bản `packages/types` cho cả hai. Tải lại tab admin cũ trước khi lưu vì backend mới yêu cầu sáu giá. Kể từ lần lưu nháp hoặc xuất bản đầu tiên theo định dạng mới, backend cũ chỉ hiểu bốn giá sẽ từ chối bản ghi này. Nếu cần quay lại giao diện cũ, giữ backend tương thích với sáu giá.

## API

| Endpoint                                | Quyền     | Ý nghĩa                                   |
| --------------------------------------- | --------- | ----------------------------------------- |
| `GET /pricing/:category`                | Công khai | Giá, nội dung, ID gói ẩn và thời điểm xuất bản |
| `GET /pricing/admin/:category`          | Admin     | Giá nháp, giá công khai và revision       |
| `PUT /pricing/admin/:category/draft`    | Admin     | Lưu nháp                                  |
| `POST /pricing/admin/:category/publish` | Admin     | Lưu và xuất bản                           |

Hai endpoint ghi nhận `{ revision, prices, hiddenPackageIds?, content? }`. Trường `prices` phải có đủ các giá của nhóm tính bằng VNĐ, kể cả gói ngừng bán. Trường `hiddenPackageIds` chỉ nhận ID thuộc nhóm và không được trùng. Gửi `[]` để mở bán tất cả. Bỏ qua `hiddenPackageIds` hoặc `content` để giữ giá trị tương ứng trong bản nháp. Revision không còn khớp trả về HTTP 409.

API công khai trả về toàn bộ giá đã xuất bản cùng danh sách gói ẩn. Giao diện dùng danh sách này để lọc thẻ giá. Các endpoint dùng `Cache-Control: no-store` và Next.js lấy giá với `cache: 'no-store'`. Khách thấy thay đổi sau khi tải lại trang. Nếu không thể tải giá, trang báo lỗi để khách thử lại.

Các mức giá gia hạn được định nghĩa trong `additionalRates` của catalog. Khi lưu nháp hoặc xuất bản nhóm Thuê studio, `prices` phải có đủ sáu khóa `phong-vo-cuc`, `phong-vo-cuc-hourly`, `phong-giay`, `phong-giay-hourly`, `phong-makeup` và `phong-makeup-hourly`. Danh sách `hiddenPackageIds` chỉ nhận ID gói chính. Dùng `phong-makeup` để ẩn cả hai giá phòng.

## Kiểm tra

```sh
npm run test --workspace=backend -- --runInBand --runTestsByPath src/pricing/pricing.service.spec.ts src/pricing/pricing.controller.spec.ts
npm run test:pricing --workspace=frontend
npm run build --workspace=backend
npm run build --workspace=frontend
```

Kiểm thử trình duyệt chạy component thật và `PricingService` thật với kho lưu trong bộ nhớ, API client và Next Link dành riêng cho kiểm thử. Nó không kết nối cơ sở dữ liệu hay phiên đăng nhập production. Bộ kiểm thử HTTP riêng xác nhận quyền truy cập và kiểm tra request bằng Nest guards/validation.
