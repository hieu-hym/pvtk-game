# Chuyển tài khoản sang Ubuntu VPS

1. Trên web cũ, thoát trận và hủy lời mời thách đấu đang chờ. Mở Menu → Xuất dữ liệu tài khoản → lưu tệp JSON. Giữ riêng tệp vì tệp chứa dữ liệu nhân vật và cho phép chuyển tài khoản.
2. Cài bộ Ubuntu theo README.md. Dùng Node.js 24. Chỉ dùng `node server/manage.mjs init-new` khi tạo DB trống; không chạy lại migration lịch sử trên DB đang có người chơi.
3. Chuyển tệp JSON lên VPS. Sao lưu DB, dừng dịch vụ trước khi nhập. Từ thư mục PVTK_Ubuntu chạy:

```bash
node server/import-account.mjs /var/lib/pvtk/game.sqlite /duong-dan/PVTK_TaiKhoan.json
```

Lệnh xác minh chữ ký bằng khóa công khai kèm bộ nguồn, nhập dữ liệu nguyên tử và in accountId. Không nhập được tệp đã chỉnh sửa hoặc tài khoản đã có dữ liệu. Không thay khóa công khai bằng khóa lấy từ tệp người chơi gửi.

4. Cấp mã liên kết một lần cho đúng accountId vừa nhập:

```bash
DB_PATH=/var/lib/pvtk/game.sqlite node server/manage.mjs claim-code ACCOUNT_ID
```

5. Khởi động lại dịch vụ. Người chơi đăng ký tên tài khoản/mật khẩu trên VPS và nhập mã liên kết ở trang đăng ký. Mã liên kết hết hạn sau 24 giờ. Kiểm tra nhân vật, pet, túi, thư trước khi mở game chính thức.

Mỗi tài khoản chỉ được nhập một lần. Tệp này không di chuyển lịch sử chat, quan hệ bạn bè giữa các tài khoản, tổ đội tạm hoặc trận chưa kết thúc. Không có dữ liệu người chơi thật trong bộ nguồn. Bộ VPS hiện chỉ nhập tệp do web cũ ký; tính năng xuất tiếp từ VPS cần cấu hình khóa ký riêng trên VPS.
