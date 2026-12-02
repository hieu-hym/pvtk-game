# V135 — 02/12/2026

- Giữ nguyên trận đang chạy khi có lời mời thứ ba; kiểm tra bận theo tài khoản, gồm nhân vật khác cùng tài khoản.
- Bỏ phản hồi lời mời lỗi thời sau mỗi điểm chờ mạng; đóng hộp mời khi mở trận, không hiện cảnh báo cũ đè giao diện chiến đấu.
- Đã có sửa tải pet-catalog theo pet đang trang bị, kể cả bản lưu thiếu templateId hoặc model dạng chuỗi. Kiểm thử kỹ năng 6040/6074 cấp 9 bằng engine thật.
- Menu → Xuất dữ liệu tài khoản: chờ lưu xong, lấy bản chụp từ DB theo danh tính xác thực, ký Ed25519. Chặn xuất khi có trận/lời mời thách đấu chưa kết thúc. Không có khóa riêng trong mã nguồn hoặc tệp xuất.
- Tệp chứa bản lưu nhân vật, pet, trang bị, tiền, nhiệm vụ, các nhân vật đã xóa còn trong bản lưu, hiện diện nhân vật, biên nhận kho, thưởng và hộp thư. Không phải bản sao toàn máy chủ: không chuyển hội thoại, quan hệ bạn bè giữa các tài khoản hoặc trận đang chạy. Không chứa mật khẩu ChatGPT.
- Import CLI xác minh chữ ký, nhập bằng một transaction, không ghi đè tài khoản đã có. Giữ ID tài khoản/nhân vật nội bộ; VPS cấp lại số công khai. Thư thưởng không phát trùng khi nhập.

## Xác minh

- `node qa/v135/invite-race.mjs`: mã hàm thật tại bốn thời điểm chờ; mã trước sửa thất bại kiểm thử này.
- `node qa/v92/regression.mjs`: ba tài khoản, mời vào trận đang chạy, nhân vật khác cùng tài khoản, 20 actor, kết thúc và phát thưởng. Mã server trước sửa trả 200 thay vì 409 cho lời mời nhắm nhân vật khác cùng tài khoản.
- `node qa/v135/pet-catalog.mjs`: cấp 9 hai kỹ năng; thiếu model, model chuỗi và số; dựng trận bằng engine thật.
- `node qa/v135/account-export-test.mjs`: cô lập tài khoản, Origin, chữ ký, nhập lại đúng bản lưu, sửa tệp bị từ chối, nhập trùng bị từ chối, chặn khi đang chiến đấu, không nhân đôi thư/thưởng.
- `npm run test:version`, `node qa/v90/test.mjs`, `git diff --check`: đạt sau sửa epoch.
- Chưa kiểm thử trực tiếp giao diện iPhone hoặc một trận với người chơi thật. Không khẳng định đã loại bỏ mọi lỗi byte của mọi kỹ năng pet.
- Chưa triển khai VPS: chưa có địa chỉ và quyền truy cập VPS.
