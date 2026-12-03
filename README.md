# Comic Studio

Trình biên tập truyện tranh chạy trên máy. Máy chủ viết bằng Rust. Trình duyệt dùng Canvas 2D để vẽ trang, dàn chữ và tạo PNG.

## Mở trên macOS

Mở **Mở Comic Studio.command** trong Finder. Giữ cửa sổ Terminal mở khi làm truyện. Có thể tự chạy `cargo run --release --locked` từ thư mục này rồi mở [Comic Studio](http://127.0.0.1:4173/).

Lần đầu biên dịch cần Rust và Cargo. Các lần sau có thể chạy bản đã biên dịch trong `target/release/comic-studio`.

## Làm truyện

1. Trong **Góc làm truyện**, chọn **Tạo thư mục** để nhóm các truyện. Tạo truyện trong thư mục đó hoặc chọn một mẫu cho trang đầu. Dự án cũ nằm trong **Tất cả truyện**.
2. Mở tab **Khung** rồi bấm hoặc kéo một mẫu lên trang. Chọn **Chỉnh khung** (G). Kéo tay nắm giữa để dời đường chia. Kéo từng đầu để tạo độ xéo. Giữ Shift để kéo theo bước 5%, hoặc nhập vị trí từng đầu trong **Thuộc tính**.
3. **Lề và khe** dùng chung một độ rộng, đo vuông góc với đường chia. Điều chỉnh **Bo trang** để đặt bán kính mặc định, bấm từng khung và chỉnh **Bo góc** để dùng bán kính riêng.
4. Trong tab **Ảnh**, chọn **Nhập thư mục** để thêm ảnh nhân vật. Để trống tên khi mỗi thư mục con là một nhân vật. Ví dụ, `Bộ ảnh/Mèo Mực/Vui.png` tạo nhóm **Mèo Mực** với trạng thái **Vui**. Nếu thư mục con là các trạng thái của cùng một nhân vật, điền tên nhân vật khi nhập. Có thể kéo hoặc bấm ảnh để thêm vào khung.
5. Trong tab **Thoại**, kéo hoặc bấm một trong bảy mẫu. Chọn đối tượng để sửa chữ, font, căn lề, giãn dòng, kiểu đuôi, màu và viền. Kéo đối tượng để dời, kéo tay nắm góc dưới để đổi kích thước. Nhấp đúp vào khung trống để thêm thoại nhanh.
6. Các trang nằm cạnh nhau. Cuộn ngang hoặc cuộn chuột khi trang vừa vùng nhìn để lướt; chọn trực tiếp trang để chỉnh sửa. Dùng ô **Trang** để nhảy nhanh, **Thêm trang** để tạo trang, menu **•••** để nhân bản, đổi thứ tự hoặc xóa. Hai nút **Thư viện** và **Chỉnh sửa** thu/mở bảng hai bên. **Xuất truyện** tạo một thư mục mới cho mỗi lần xuất dưới `exports/`, gồm `trang-001.png`, `trang-002.png` … ở 900 × 1200 px.

Chọn khung → **Tải ảnh nền** để nhập nền trực tiếp, hoặc **Chọn từ thư viện**. Nền tự phủ khung và khóa vị trí; chỉnh **Độ mờ** ngay trong bảng chỉnh sửa. Chọn **Chỉnh ảnh nền** để đổi cách phủ ảnh, lật hoặc mở khóa. Trong **Lớp trên trang**, dùng biểu tượng mắt/khóa để ẩn/hiện và khóa từng đối tượng.

Trong **Viền & nền khung**, chỉnh màu, độ dày 0–32 px, nét liền/đứt/chấm hoặc không viền. **Dùng viền này cho cả trang** đặt kiểu chung; **Theo viền chung của trang** bỏ chỉnh riêng của khung. Trong **Thiết lập trang**, viền mặc định chỉ tác động các khung chưa chỉnh riêng. Các thao tác đều có thể hoàn tác; đường báo lựa chọn không xuất vào PNG.

Chọn ảnh hoặc thoại → **Vị trí & kích thước** để nhập X/Y, kích thước và căn trái/giữa/phải/trên/dưới theo khung hoặc trang. Sau khi chọn đối tượng trên canvas, dùng mũi tên để dịch 1 px, giữ Shift để dịch 10 px. Đối tượng khóa vị trí không nhận thao tác căn/dịch/đổi kích thước. Độ mờ lời thoại nằm trong **Bong bóng & màu sắc**.

Lời thoại chọn **Tự do trên trang** để vượt ra ngoài khung. Nhấp chuột phải lên đối tượng, khung hoặc vùng trống để mở thao tác tương ứng. Các thiết lập nâng cao nằm trong nhóm có thể mở/thu gọn.

Dự án và ảnh nguồn tự lưu trong `data/`. Thư mục đặt tên nằm trong `data/folders/`. Ảnh hỗ trợ PNG, JPG, WebP, GIF và SVG tự chứa, tối đa 24 MB mỗi ảnh. Trang xuất là ảnh tĩnh. Mỗi dự án có tối đa 200 trang. Sao lưu cả thư mục `data/` để giữ bản còn chỉnh sửa được.

## Phím tắt

| Phím | Chức năng |
|---|---|
| V | Chọn đối tượng |
| H hoặc giữ Space | Di chuyển vùng nhìn |
| G | Chỉnh khung |
| T | Mở bộ mẫu thoại |
| Page Up / Page Down | Trang trước / sau |
| ⌘/Ctrl+D | Nhân bản đối tượng |
| Enter | Sửa lời thoại đang chọn |
| Delete | Xóa đối tượng đang chọn |
| ⌘/Ctrl+Z | Hoàn tác |
| ⌘/Ctrl+Shift+Z | Làm lại |

Chuột phải vào vùng trống của khung → **Chia khung dọc** hoặc **Chia khung ngang**. Khung con kế thừa viền, nền và bo góc; ảnh nền được cắt tiếp vào cả hai khung. Đối tượng thường được giữ trong một khung con và thu nhỏ nếu cần. Có thể kéo đường chia mới, chia tiếp tối đa 32 khung/trang, hoàn tác hoặc chọn lại mẫu để thay bố cục tùy chỉnh.

Thoại có hai nút **Ra ngoài khung / Cắt trong khung**, góc xoay −180°…180° và nút ±15°/0°. Kéo chấm tròn phía trên để xoay (Shift: bước 15°), kéo góc vuông để đổi kích thước kể cả khi đã xoay. Thư viện **Tag** tách khỏi **Thoại**, có tag trắng tùy chỉnh màu nền, chữ, viền và bo góc. Thư viện bổ sung Thoại tối giản, Thoại mềm và tag nhân vật/địa điểm/thời gian/chú thích. Ba font Be Vietnam Pro, Nunito, Patrick Hand được nhúng offline từ https://github.com/google/fonts; giấy phép OFL nằm trong `public/fonts/`. Font hệ thống cũ được giữ để tương thích truyện đã tạo.

## Công cụ studio mở rộng

- **Chọn nhiều:** Shift+bấm hoặc quét vùng trống trên trang; ⌘/Ctrl+A chọn các đối tượng không khóa. Thanh nổi cung cấp thao tác nhanh, bảng phải chuyển sang căn lề/giãn đều. ⌘/Ctrl+G nhóm, Shift+⌘/Ctrl+G tách; kéo một thành viên để di chuyển nhóm. Mũi tên dịch cả lựa chọn; Shift tăng bước lên 10 px.
- **Chép qua trang:** Chép trên thanh nổi hoặc chuột phải, chuyển trang rồi chuột phải → Dán vào trang. ⌘/Ctrl+C/V dùng bộ nhớ tạm nội bộ của dự án; chưa chép xuyên dự án.
- **Bắt dính:** đường căn theo tâm/cạnh của trang, khung và đối tượng khi kéo một đối tượng; giữ Alt để tạm tắt. Không áp dụng bắt dính cho thao tác xoay hoặc kéo cả nhóm.
- **Thoại:** nhấp đúp hoặc chọn Sửa chữ để gõ ngay trên trang. ⌘/Ctrl+Enter hoàn tất, Escape hủy. Kéo chấm màu aqua ở đầu đuôi để chỉ người nói; mẫu Suy nghĩ vẫn dùng đuôi chấm cố định. Lề chữ, giãn dòng, độ cong đuôi và bo góc ở các nhóm thuộc tính. Cảnh báo khi chữ bị cắt. Lưu kiểu để thêm lại mẫu trong dự án.
- **Khung:** chuột phải → Chia theo tỉ lệ (15–85%), chọn co vừa nội dung / giữ hình học và cắt / đưa nội dung ra trang. Menu Gộp / sắp xếp cho gộp các ô kề chung toàn bộ cạnh, đổi thứ tự đọc, chuyển nội dung hoặc xóa khung. Xóa khung giữ lại đối tượng trên lớp tự do. Mẫu bố cục lưu riêng cho từng dự án.
- **Ảnh:** Đổi trạng thái trên thanh nổi giữ nguyên hình học. Nút ★ và bộ lọc yêu thích giúp chọn lại nhanh. Dời / cắt ảnh nền mở khóa nền để kéo vùng hiển thị và đổi kích thước; khóa lại khi xong. Cắt ảnh là cắt hiển thị theo khung, không sửa ảnh gốc.
- **Trang & chương:** đổi tên, ghi chương, đánh dấu bản nháp/hoàn tất và kéo thẻ để sắp xếp. Tập trung thu hai bảng và khôi phục lại trạng thái trước đó; Hai trang tính mức thu phóng để xem một cặp trang.
- **Lưu trữ… → Phiên bản:** máy chủ lưu ảnh chụp JSON trước thay đổi, không quá một lần trong 5 phút; có mốc thủ công. Khôi phục tạo mốc bảo vệ hiện tại và có thể hoàn tác. Ảnh nguồn được giữ trong dự án. Bản nháp chưa lưu được giữ bằng localStorage khi trình duyệt còn dung lượng. Không thay thế bản sao lưu toàn bộ thư mục `data/`. Hai tab có phiên bản lưu khác nhau bị chặn ghi đè, cần mở lại rồi quyết định khôi phục bản nháp.
- **Lưu trữ… → Đóng gói:** tải `.comic.json` chứa trang, mẫu, metadata và ảnh nguồn; Mở gói dự án ở màn hình đầu nhập thành dự án mới. Gói nhập giới hạn 200 MB, mỗi ảnh 24 MB.
- **Xuất:** chọn trang dạng `1,3-5`, chọn 900×1200 / 1800×2400 / 2700×3600, PNG / PDF+PNG / CBZ+PNG. Mỗi lần tạo thư mục mới; các trang được đánh số lại liên tiếp theo thứ tự đã chọn. PDF gồm ảnh JPEG, chưa phải chữ/vector, chưa có CMYK, bleed hay chuẩn nhà in. PDF/CBZ giới hạn tổng dữ liệu ảnh 200 MB mỗi đợt. Ảnh được tải theo từng trang xuất để giảm bộ nhớ.

## Kiểm tra bản nâng cấp

`node --test tests/studio.test.mjs` kiểm tra chia tỉ lệ, phạm vi xuất, cấu trúc ZIP và offset PDF. `cargo build --release --locked` biên dịch bản phát hành. Kiểm thử giao diện trên bản sao dữ liệu: chọn/nhóm/chép 7 đối tượng qua trang và hoàn tác; chia 35/65; sửa chữ trực tiếp, kéo đuôi, lưu mẫu; tên/chương/trạng thái trang; tạo mốc; nhập lại gói; PDF hai trang 1800×2400; CBZ một trang; ảnh nền và thay trạng thái. Dự án tổng hợp 200 trang/3.000 bong bóng mở và chuyển đến trang 200, chỉ hai canvas được cấp độ phân giải đầy đủ tại vị trí kiểm tra. Đây chưa phải benchmark cho hàng nghìn ảnh lớn hoặc chứng nhận in ấn.

### Kiểu chữ và trạng thái làm việc

Giao diện dùng Roboto nhúng offline (Google Fonts, giấy phép `public/fonts/Roboto-OFL.txt`); tiêu đề cũng dùng Roboto với khoảng chữ bình thường. Mẫu thoại mới mặc định dùng Patrick Hand, giãn dòng 1,28. Font của đối tượng đã tạo được giữ nguyên. Chọn một lời thoại → **Căn chữ & kiểu chữ → Dùng font này cho thoại mới** để đặt mặc định riêng cho truyện; có thể chọn Roboto.

Trang đầu có **Tiếp tục vẽ** cho dự án mở gần nhất, nhãn Đang làm/Hoàn tất và số trang được đánh dấu xong. Tiến độ lấy từ trạng thái trang trong **Trang & chương**, không suy đoán khối lượng vẽ. Thời gian lưu tương đối được cập nhật mỗi 15 giây; rê chuột để xem ngày giờ cụ thể. Thanh trên của trình biên tập hiển thị trang đang sửa, trạng thái đang lưu/lỗi và lần lưu thành công gần nhất. Nút **Lưu** hoặc ⌘/Ctrl+S ghi thay đổi đang chờ; nếu không có thay đổi, thời điểm lưu trước đó được giữ nguyên.

Khi mở ứng dụng, màn hình khởi động chờ font offline và dữ liệu sẵn sàng trước khi hiện workspace. Trang đang vẽ được khôi phục trước lần vẽ đầu. Văn bản tiếng Việt được chuẩn hóa NFC; xuống dòng và rút gọn chữ giữ nguyên cụm ký tự–dấu. Overlay dùng xám trong và blur nhẹ, bảng màu aqua/turquoise–galaxy với gradient lavender/mauve.

### Quản lý dự án trên dashboard

Chuột phải vào thẻ truyện hoặc bấm **⋯** để mở dự án, đổi tên, chuyển thư mục, mở Finder hoặc xóa. Shift+F10 cũng mở menu; dùng phím mũi tên và Escape để điều khiển. Xóa cần xác nhận và đưa truyện vào **Thùng rác** ở thanh bên; có thể khôi phục từ menu tại đó. Ảnh nguồn và trang vẫn được giữ trên máy, chưa có xóa vĩnh viễn. Chuyển thư mục di chuyển cả thư mục dự án; thao tác quản lý kiểm tra phiên bản để tránh ghi đè thay đổi từ tab khác.
