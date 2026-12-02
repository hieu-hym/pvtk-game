# PVTK Ubuntu V136

Bản này chạy trên Node.js 24, có SQLite, đăng ký và đăng nhập bằng tên tài khoản/mật khẩu. Không cần Java hoặc tài khoản ChatGPT. Đọc README.md để cài Node, Caddy, dịch vụ và HTTPS.

## Tạo máy chủ mới, chưa có dữ liệu

Từ thư mục bộ nguồn:

```bash
node server/manage.mjs init-new
node server/manage.mjs create-admin admin
```

Lệnh thứ hai yêu cầu nhập mật khẩu ẩn, dài 12–128 ký tự. Không có mật khẩu admin chung trong gói. Tên tài khoản admin có thể thay bằng tên khác.

Cấu hình PUBLIC_ORIGIN là tên miền HTTPS thực tế và DB_PATH là đúng đường dẫn SQLite. Các lệnh quản trị phải dùng cùng DB_PATH với dịch vụ. Nếu DB_PATH không được đặt, lệnh dùng data/game.sqlite trong thư mục bộ nguồn.

## Đăng nhập và quản trị

- /register: đăng ký tài khoản người chơi.
- /login: đăng nhập tài khoản/mật khẩu.
- /account: đổi mật khẩu.
- Tài khoản admin có nút Quản trị game trên trang tài khoản và trong Menu game. /admin và API quản trị kiểm tra quyền phía máy chủ; tài khoản thường không được truy cập.

## Chuyển dữ liệu cũ

Đọc CHUYEN_TAI_KHOAN_V135.md. Công cụ nhập kèm gói xác minh chữ ký tệp xuất V135. Sau khi nhập, cấp mã liên kết một lần cho người chơi; họ đăng ký tài khoản mới kèm mã để nhận lại dữ liệu cũ. Không chạy init-new hoặc migration lịch sử trên DB đang có dữ liệu.

Bộ nén không chứa tài khoản, mật khẩu hoặc dữ liệu người chơi thật. Đây là bộ cài, chưa có máy chủ VPS được triển khai.
