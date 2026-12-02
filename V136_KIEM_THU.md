# V136 — bộ chuẩn bị VPS

- Gỡ đúng mục gộp “Dữ liệu ghi nhận / Thú cưng và danh hiệu” trong chức năng offline. Cửa hàng thú cưng và các hệ thống pet/danh hiệu của nhân vật vẫn hoạt động.
- Xóa catalog và nhóm đồ giám vật phẩm; bỏ các đoạn tự bổ sung vật phẩm vào đồ giám. Giữ định nghĩa vật phẩm và tách riêng chỉ số hình túi pet cần thiết, tránh mất hình pet.
- Thêm Đầu trọc (style=0, màu=0) cho nam và nữ tại shop tóc 51, cùng giá miễn phí theo quy tắc Viện thẩm mỹ hiện hành.
- Bộ Ubuntu sử dụng tên tài khoản/mật khẩu, cookie phiên riêng và quyền admin nội bộ. Trang quản trị không cần đăng nhập ChatGPT. Bộ dựng chuyển các đường đăng nhập/đăng xuất sang /login và /logout.
- Không tạo mật khẩu admin mặc định. Tạo admin bằng lệnh nhập mật khẩu ẩn trên VPS.

Kiểm tra đã đạt: qa/v136/test.mjs (engine thật, đồ giám trống, đổi tóc không đè mặt/trang phục, từ chối ngoại hình cũ), npm run test:version, qa/v90/test.mjs, git diff --check; Ubuntu server/test.mjs (đăng ký, đăng nhập, phân quyền admin, CSRF, chống giả danh tính, chuyển tài khoản một lần, lưu bền vững).

Chưa kiểm chứng trực quan đầu trọc trên iPhone. Chưa triển khai VPS vì chưa có thông tin truy cập. Bản này được đóng gói để cài VPS theo yêu cầu; không đổi cơ chế đăng nhập của Site đang chạy trong lúc người chơi cần xuất dữ liệu cũ.

Tái tạo bộ VPS: giải nén bộ Ubuntu trước, chạy `node qa/v136/build-ubuntu.cjs /đường/dẫn/PVTK_Ubuntu`, sau đó `node server/test.mjs` trong thư mục đó. Không chạy lại migration trên dữ liệu đang dùng.
