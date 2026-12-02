# Phong Vân Kỳ Ảo trên Ubuntu

Bộ chạy riêng V136: đăng nhập tài khoản/mật khẩu và quyền admin nội bộ.

## Thành phần đã bổ sung

- Node.js 24 và SQLite lưu dữ liệu bền vững, tái sử dụng engine và API của V136.
- Đăng ký và đăng nhập bằng tên tài khoản, mật khẩu. Tên tài khoản 3–32 chữ cái Latin/chữ số/gạch dưới, không phân biệt hoa thường. Mật khẩu 12–128 ký tự.
- Mật khẩu băm scrypt. Cookie phiên HttpOnly, Secure trên HTTPS, SameSite=Lax. Phiên hết hạn sau 7 ngày. Đổi mật khẩu hủy các phiên cũ.
- Chặn giả mạo danh tính qua header và yêu cầu ghi khác origin. Giới hạn thử đăng nhập theo IP và tên tài khoản. Tối đa hai phép băm mật khẩu chạy đồng thời, với hàng đợi tối đa 32 yêu cầu, để giới hạn RAM.
- Quyền admin lưu tại local_accounts. Trang /admin dùng các chức năng quản trị hiện có. Quyền được kiểm tra ở máy chủ.
- Tài khoản cũ dùng mã chuyển một lần do quản trị viên cấp sau khi xác minh chủ tài khoản. Mã có hạn 24 giờ. Tài khoản mới nhận lại đúng ID cũ, giữ liên kết nhân vật, pet, trang bị, thư và quan hệ.
- Tài nguyên hỗ trợ đọc từng đoạn HTTP Range và truyền dòng từ đĩa.

Cấu hình lựa chọn cho bộ chạy này là SQLite và Node.js 24. Chưa có phép đo sức chứa người chơi. Truy vấn SQLite đồng bộ vẫn có thể là điểm nghẽn khi tải lớn. Giới hạn đăng nhập mặc định là 40 lần thử mỗi IP và 20 lần thử mỗi tên tài khoản trong 15 phút.

## Trạng thái dữ liệu

Gói này chứa mã và tài nguyên game. Cơ sở dữ liệu người chơi thực tế cần được xuất và chuyển riêng vào thời điểm chuyển máy chủ. Các phép thử sử dụng dữ liệu mẫu. Bản xuất cần được kiểm tra nhất quán và đối chiếu số lượng tài khoản, nhân vật, thư, pet, trang bị trước khi đưa vào phục vụ.

Dữ liệu hiện có phải được nhập đầy đủ cùng schema, index và trigger vào SQLite. Dùng bản xuất nhất quán hoặc SQLite backup API, tránh sao chép riêng tệp .sqlite đang có dữ liệu chưa checkpoint trong WAL. Lệnh attach-auth chỉ thêm bảng xác thực. Lịch sử migration chứa lệnh thu hồi vật phẩm và kỹ năng, chỉ chạy toàn bộ lịch sử khi khởi tạo dữ liệu trống bằng init-new.

## Chuẩn bị Ubuntu

Cần Node.js 24.12 trở lên thuộc nhánh 24 tại /usr/bin/node và Caddy đã cài đặt. Cần tên miền trỏ đến VPS, cổng 80/443 cho HTTPS. Dịch vụ Node chỉ lắng nghe 127.0.0.1. Cấu hình Caddy đặt lại X-Real-IP từ địa chỉ kết nối để giới hạn đăng nhập đúng IP.

Đặt nội dung gói tại /opt/pvtk. Tạo tài khoản hệ thống và thư mục dữ liệu bằng các lệnh sau.

```sh
sudo useradd --system --home /var/lib/pvtk --shell /usr/sbin/nologin pvtk
sudo install -d -o pvtk -g pvtk -m 700 /var/lib/pvtk
sudo cp /opt/pvtk/server/pvtk.env.example /etc/pvtk.env
sudo chmod 600 /etc/pvtk.env
sudo cp /opt/pvtk/server/pvtk.service /etc/systemd/system/pvtk.service
```

Chỉnh PUBLIC_ORIGIN trong /etc/pvtk.env thành tên miền thật, ví dụ https://game.example.com. Chỉnh tên miền tương ứng trong cấu hình Caddy từ server/Caddyfile.example. Khi VPS đã có website khác, ghép khối cấu hình này vào cấu hình Caddy hiện có.

## Gắn cơ sở dữ liệu đã chuyển

Sau khi nhập bản xuất vào /var/lib/pvtk/game.sqlite và cấp quyền tệp cho pvtk, chạy lệnh sau.

```sh
sudo -u pvtk env DB_PATH=/var/lib/pvtk/game.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs attach-auth
```

Trường hợp kiểm thử một máy chủ với dữ liệu trống, dùng init-new trên một đường dẫn tệp chưa tồn tại.

```sh
sudo -u pvtk env DB_PATH=/var/lib/pvtk/test.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs init-new
```

## Tạo quản trị viên

Chọn tên tài khoản quản trị. Lệnh yêu cầu nhập mật khẩu ẩn trên terminal. Tham số OLD_ID tùy chọn gắn admin với tài khoản game cũ đã được xác minh.

```sh
sudo -u pvtk env DB_PATH=/var/lib/pvtk/game.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs create-admin USERNAME OLD_ID
```

Bỏ OLD_ID để tạo tài khoản quản trị mới. Mật khẩu không được truyền trên dòng lệnh. Công cụ cũng nhận mật khẩu qua stdin để tích hợp triển khai, không ghi giá trị này vào log.

## Chuyển người chơi cũ

Xác minh chủ sở hữu tài khoản cũ, sau đó cấp mã cho đúng ID tài khoản trong game_saves.user_id. ID tài khoản khác với mã nhân vật công khai.

```sh
sudo -u pvtk env DB_PATH=/var/lib/pvtk/game.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs claim-code OLD_ID
```

Lệnh in mã một lần, cần chuyển riêng cho chủ tài khoản đã xác minh. Người chơi mở /register, chọn tên tài khoản và mật khẩu, nhập mã chuyển. Mã được tiêu thụ trong cùng giao dịch tạo tài khoản. Gọi lại claim-code trước khi sử dụng sẽ thay mã cũ. Tài khoản đăng ký mới để trống mã nhận ID mới.

## Khởi chạy

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now pvtk
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl status pvtk
```

Kiểm tra tên miền, đăng nhập hai người khác nhau, vào đúng nhân vật, lưu rồi tải lại, chơi trận, nhận thưởng, chat/thư và thao tác admin trước khi chuyển người chơi sang địa chỉ mới. Địa chỉ /api/game/health kiểm tra các bảng nghiệp vụ.

## Quản trị tài khoản

```sh
sudo -u pvtk env DB_PATH=/var/lib/pvtk/game.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs reset-password USERNAME
sudo -u pvtk env DB_PATH=/var/lib/pvtk/game.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs role USERNAME admin
sudo -u pvtk env DB_PATH=/var/lib/pvtk/game.sqlite /usr/bin/node /opt/pvtk/server/manage.mjs role USERNAME player
```

Đổi quyền hủy phiên cũ. Công cụ bảo vệ tài khoản admin cuối cùng. Người chơi đổi mật khẩu tại /account. Khôi phục mật khẩu hiện do người quản trị VPS thực hiện sau khi xác minh chủ tài khoản.

## Xác minh đã thực hiện

- npm test chạy qua HTTP với SQLite thật. Đã thử giả mạo header, đăng ký thường không nhận quyền admin, chặn nguồn khác, trùng tên, sai mật khẩu, nhận tài khoản cũ, mã dùng một lần, đọc bản lưu đúng ID và từ chối ID khác.
- Đã thử đổi mật khẩu vô hiệu phiên cũ, quyền trang admin, đọc hơn 2.000 mục catalog, game health, trang vào game, tệp tài nguyên đọc đoạn, đăng xuất, rollback giao dịch lỗi và mở lại tệp SQLite.
- Đã thử đăng ký bốn tài khoản đồng thời, mỗi tài khoản nhận ID riêng.
- Bộ kiểm thử quản trị V101 đã chạy qua với bộ kết nối SQLite mới, gồm phát vật phẩm, nhận thư, gửi lại chống trùng, sửa bảng rơi, thông báo và rollback lỗi.
- Mã JavaScript trang đăng nhập đạt kiểm tra cú pháp.
- Trên nguồn V128, npm run test:version, node qa/v90/test.mjs và git diff --check đã đạt.
- Chưa xác minh trực quan trên trình duyệt điện thoại, chưa kiểm thử trên VPS của chủ game, chưa kiểm thử tải đồng thời và chưa chuyển cơ sở dữ liệu thực tế.

Nguồn kỹ thuật tham khảo cho băm mật khẩu và bộ kết nối SQLite

https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html

https://nodejs.org/api/sqlite.html
