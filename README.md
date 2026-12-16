# AutoShift v10

Bản làm việc độc lập tại C:\AutoShift_v10. Giữ V8 để chạy hệ thống cũ. Các thay đổi sau này trong hai thư mục không tự đồng bộ.

## Chạy thử trên máy này

Mở PowerShell tại thư mục V10 và chạy

```powershell
npm.cmd --prefix .\cloud run demo:solver
```

Mở địa chỉ 127.0.0.1 có đuôi /#annual in trên màn hình. Demo tự build Vue, tạo D1 tạm, chạy Worker trong Node và khởi động Solver. Dùng dữ liệu giả lập năm 2027 và danh tính thử nghiệm. Chỉ dùng trên máy cá nhân, không mở cổng ra mạng. Nhấn Ctrl+C để dừng hoặc chờ 15 phút. Không dùng demo để nhập dữ liệu thật.

## 1. Nghiệp vụ đã đối chiếu

Đối chiếu hàm run_workflow của V8, chuyển khóa nhân sự về số và lập báo cáo. Giữ Annual, Year Balance, Replan, Repair và Tết Repair. Thay đổi cần Replan đi qua phương án chờ duyệt. Kiểm tra lịch trước khi áp dụng.

## 2. Kết nối Cloudflare

Trình duyệt dùng Vue và /api cùng tên miền. Worker xác thực Access JWT, kiểm tra quyền và CSRF. D1 là nguồn chính. Máy Solver nhận việc và gửi kết quả qua HTTPS. Khi máy tắt, web vẫn phục vụ qua Worker, việc mới cần đợi Solver.

Giữ nguyên tên Worker, binding DB, mã D1, ASSETS, tên miền Access và audience trong cloud/wrangler.json. Giữ nguyên phiên bản ứng dụng trong cấu hình. V10 và V8 cùng trỏ tới tài nguyên Cloudflare cũ. Deploy từ V10 có thể thay thế Worker hiện hành.

Chỉ chạy lệnh dưới đây khi Worker đã có API Solver, migration tương thích, CSRF_SECRET và SOLVER_EMAIL khớp email đăng nhập Access của tài khoản Solver có quyền admin. Cấp JWT Access còn hạn qua biến môi trường AUTOSHIFT_ACCESS_JWT của tiến trình. Không lưu vào file, dòng lệnh hoặc log. Thay phần trong ngoặc bằng địa chỉ HTTPS gốc của ứng dụng đã được bảo vệ.

```powershell
python -B .\solver\runner.py --url "https://<ten-mien-ung-dung>"
```

Lệnh này nhận việc thật nếu có. Dừng bằng Ctrl+C. Nếu phiên Access hết hạn, cấp lại JWT và chạy lại. Khi chuyển sang máy Solver khác, giữ nguyên đường dẫn solver và cloud/src/services/config-v8.json. Máy Solver không cần khóa D1.

## 3. Cấu trúc và các thay đổi

- frontend chứa Vue, TypeScript, tài nguyên và kiểm thử. vite.config.ts chuyển proxy phát triển từ cổng 8008 sang Worker ở 8787.
- cloud/src chứa API. Gộp listJobs vào routes/bootstrap.js và sửa import trong index.js. services/config-v8.json dùng chung tên mục tiêu với Solver. Giữ các khóa mục tiêu tương thích với Python.
- cloud/tests chứa schema V8 trống và các bài kiểm thử. Đã sửa đường dẫn, bổ sung kiểm thử xác thực demo và sửa tải trang, logo ở demo. cloud/tools/import-v8.js chỉ dùng khi cần nhập SQLite vào D1 local riêng.
- solver/runner.py nhận việc. adapter.py gom các hàm cần thiết từ worker, store và run_report. solver/autoshift giữ mã Python gốc cần thiết. storage và lịch mẫu phục vụ kiểm thử giả lập. Không mang theo máy chủ FastAPI, giao diện local cũ hoặc thư mục dữ liệu.
- .gitignore loại trừ cache, dữ liệu và thông tin đăng nhập. Đã sao chép các gói Node có sẵn trên máy, không cài thêm. Khi chuyển máy giữ package-lock.json từng thư mục và solver/requirements.txt. Môi trường kiểm thử dùng Node 26.15.0, Python 3.14.2 và OR-Tools 9.15.6755.

## 4. Kiểm thử ngày 15/12/2026

```powershell
npm.cmd --prefix .\cloud test -- --test-timeout=60000
npm.cmd --prefix .\cloud run test:solver
```

Backend 56/56 PASS. Tích hợp Vue, HTTP, D1 tạm, Python và xuất nhập JSON 1/1 PASS. Tổng 57 PASS, 0 FAIL. Kiểm tra HTTP riêng đạt cho HTML, JS, CSS, logo, API cùng nguồn và từ chối truy cập thiếu danh tính.

| Luồng | Kết quả trong lần chạy |
| --- | --- |
| Annual | SEED_READY, FEASIBLE, 12 tháng |
| Year Balance | VALIDATED, OPTIMAL, 84 ô thay đổi |
| Replan | VALIDATED, OPTIMAL, 16 ô thay đổi |
| Repair | VALIDATED, OPTIMAL, 1 ô thay đổi |
| Tết Repair | RESIDUAL_REMAINS, OPTIMAL, 33 ô thay đổi |

Các luồng dùng thời gian và danh sách mục tiêu rút gọn. Số ô có thể thay đổi. OPTIMAL của bước tối ưu Tết vẫn có thể đi kèm mục tiêu chưa đạt. Xem báo cáo trước khi duyệt.

## 5. Build

npm.cmd --prefix .\frontend run build đã qua vue-tsc và Vite. Wrangler deploy --dry-run đã đóng gói Worker thành công, gzip 49,68 KiB. Không triển khai.

## 6. Cơ sở dữ liệu

Giữ nguyên 9 migration và wrangler.json theo đối chiếu từng byte. Không tạo migration mới, không sao chép SQLite, D1 local cũ hay phiên đăng nhập. Không đọc hoặc ghi D1 remote.

## 7. Giới hạn

Chưa kiểm tra đăng nhập Zero Trust thật, trạng thái migration hay secret trên Cloudflare. Chưa nghiệm thu trực quan trên trình duyệt. Việc tách thư mục không bổ sung nghiệp vụ gửi thư, đổi ca hoặc các công cụ Excel của bản local.

## 8. Nghiệm thu

Mở demo, kiểm tra giao diện Nhân sự và lịch. Chạy Annual, xem trước rồi áp dụng trong demo. Chạy Year Balance từ tháng 12. Thử thay đổi nhân sự cần Replan, kiểm tra tháng 11 không đổi. Kiểm tra Repair và Tết Repair, xem các mục tiêu còn thiếu. Dừng demo sau khi thử.

## 9. Bước tiếp theo

Mở C:\AutoShift_v10 làm thư mục làm việc chính. Sau nghiệm thu local, kiểm tra trạng thái Worker, các migration và quyền Solver trên Cloudflare khi được phép. Chỉ triển khai sau khi xác nhận đúng môi trường và được phê duyệt.


## Gỡ khối Dữ liệu ưu tiên khỏi Cấu hình

1. Đã đối chiếu priority_inputs.py của V8. Khối này lưu ngày công bố thủ công, nguyện vọng và phút OT dự kiến theo năm.
2. V10 bỏ cả ba đầu vào, không tự thay bằng dữ liệu từ nơi khác. Hai mục tiêu Giữ ngày đã công bố và Đáp ứng nguyện vọng không còn trong danh sách lựa chọn, kể cả với nguyện vọng đã duyệt. Vẫn giữ đăng ký, công bố, khóa lịch và thống kê OT.
3. Trong frontend, SettingsView.vue bỏ phần nhúng và hướng dẫn, đã xóa PriorityInputs.vue. Trong cloud/src, routes/catalog.js và services/catalog.js bỏ API và kiểm tra đầu vào cũ, services/config-v8.json bỏ hai mục tiêu, repositories/year-data.js và repositories/solver.js bỏ truy vấn. services/planning.js, solver/adapter.py và solver/runner.py bỏ bước ghép dữ liệu và trường nhật ký cũ. cloud/tools/import-v8.js không nhập bảng này. Kiểm thử cập nhật tại frontend/tests/planning.mjs và cloud/tests/{catalog.test,planning.test,v8-db.test,solver-pipeline}.js.
4. Local 58 PASS, 0 FAIL gồm 56 backend, 1 giao diện Vue và 1 tích hợp cả năm luồng. Đã sửa lỗi nhật ký Annual còn đọc trường cũ rồi chạy lại. Với bản ghi cũ giả lập trong D1, cả năm tác vụ mới chỉ nhận config và options trong request_json. Tết Repair hợp lệ nhưng còn mục tiêu chưa đạt.
5. Build Vue và đóng gói Worker dry-run đạt.
6. Không sửa migration hoặc xóa bảng, không đổi thuật toán OR-Tools. Không ghi đè cấu hình D1 cũ khi đọc.
7. Khi đọc cấu hình cũ, hệ thống bỏ hai mục tiêu đã gỡ, giữ thứ tự còn lại và tham số. Nếu không còn mục tiêu nào, V10 dùng thứ tự mặc định. Cần rà lại thứ tự trước khi chạy thật.
8. Trên demo vào Cấu hình, kiểm tra phần ngày lễ ngay sau các thiết lập xếp lịch, không còn ba mục nhập thủ công. Kiểm tra danh sách mục tiêu và phần Tài khoản độc lập của Admin.
9. Khi triển khai cần xử lý xong hàng đợi cũ trước và cập nhật Worker cùng Solver tương thích. Chưa deploy hoặc thay đổi dữ liệu thật.


## Quản lý tài khoản trong hồ sơ nhân sự

1. Đối chiếu routes/accounts.py và catalog.py của V8. Nhân sự thuộc từng năm, tài khoản dùng chung. Email nhận thông báo và email Zero Trust độc lập.
2. Admin vào Nhân sự để tạo hoặc sửa hồ sơ. Nếu chưa cấp tài khoản, có thể bỏ trống email Zero Trust. Nhập email để cấp tài khoản hoạt động, mặc định quyền Nhân viên. Backend tự lấy tên, ID và sinh username nội bộ. Tên đăng nhập cũ giữ nguyên. Tài khoản đã cấp có thể đổi quyền hoặc khóa. Cấu hình chỉ quản lý tài khoản độc lập như Solver, quản lý và người chỉ xem.
3. frontend/src/views/PersonnelView.vue tích hợp cấp quyền, AccountView.vue ẩn tên nội bộ. frontend/src/components/AccountSettings.vue lọc tài khoản độc lập. cloud/src/index.js và services/accounts.js kiểm tra dữ liệu. repositories/accounts.js chuẩn bị lệnh dùng chung cho repositories/personnel.js và personnel-edit.js để lưu cùng một batch D1. frontend/tests/planning.mjs và cloud/tests/personnel-edit-db.test.js kiểm tra giao diện, phân quyền và hoàn tác.
4. Kiểm thử cuối của module đạt 57/57 backend và 1/1 Vue, tổng 58 PASS và 0 FAIL. Bao gồm cấp tài khoản khi tạo và sửa, trùng email, sai ID, bản ghi cũ, Admin tự khóa, nhật ký, thay đổi quyền và phiên bản dữ liệu.
5. Build Vue TypeScript và Vite thành công. Không chạy lại Solver vì module không sửa thuật toán hoặc luồng xếp lịch.
6. Giữ users và employee_profiles. Không migration. Đổi quyền riêng không tăng generation hoặc profile_revision. Thay đổi ca cần Replan vẫn theo luồng cũ.
7. Chỉ đọc thống kê SQLite V8. Có 21 hồ sơ trong một năm demo. Kiểm tra tên khác nhau trên cùng ID khi liên kết chỉ phát hiện một số xung đột, chưa chứng minh danh tính xuyên năm. Không bật thêm quyền đổi ca. Không thay đổi luồng đăng nhập, đăng xuất hoặc cấu hình Access.
8. Nghiệm thu trên demo với dữ liệu giả. Mở Nhân sự, sửa một hồ sơ và nhập email Zero Trust khác email thông báo. Lưu rồi mở lại để kiểm tra trạng thái. Thử trùng email trên hồ sơ khác và kiểm tra thay đổi bị hoàn tác. Trong Cấu hình kiểm tra chỉ còn tài khoản độc lập.
9. Xác minh tính ổn định ID trên nhiều năm trước khi sử dụng quyền đổi ca thực tế. Chưa triển khai Cloudflare.


## Một bảng kiểm tra lịch vận hành

1. Đối chiếu schedule_checks/policy.py V8 và luồng công bố V10. Khi công bố, lịch dự kiến vẫn được kiểm tra theo mức chính thức.
2. Hai cột mức kiểm tra dùng chung số người, số phụ trách và số người gối ca. Khi định biên cũ khác nhau, bảng hiển thị cảnh báo và lấy số chính thức làm gợi ý. Chỉ cập nhật hai bên khi lưu.
3. OperationalPolicy.vue dùng một bảng. style.css và styles/mobile.css bỏ kiểu riêng của hai khung. cloud/src/services/catalog.js kiểm tra ba giá trị chung. frontend/tests/planning.mjs và cloud/tests/v8-db.test.js kiểm tra hiển thị, khôi phục mặc định, lưu và từ chối dữ liệu lệch.
4. Local 59 PASS, 0 FAIL gồm 57 backend và 2 Vue. Lệnh kiểm thử bảng từ thư mục V10 là node --input-type=module -e "import {policyUi} from './frontend/tests/planning.mjs';await policyUi()".
5. Build Vue và Wrangler dry-run đạt.
6. Không migration. Giữ cấu trúc D1, revision và xác nhận đổi ca.
7. Chưa nghiệm thu trực quan, không deploy. Không chạy lại OR-Tools vì phần kiểm tra vận hành độc lập với thuật toán.
8. Trong Cấu hình, đặt đủ người ở mức Cảnh báo cho dự kiến và Bắt buộc cho chính thức. Nhập định biên một lần, lưu và mở lại để đối chiếu.
9. Kiểm tra định biên cũ trước lần lưu đầu tiên nếu có cảnh báo.


## Nhập xuất Excel theo mẫu V9 và duyệt ngoại lệ vận hành

1. Đối chiếu excel/{reader,writer,styles}.py, schedule_checks/excel.py, reports.py và operations/{schedules,swaps}.py của V9. Giữ mẫu lịch A3 ngang, màu cuối tuần/ngày lễ/ô đổi, sheet ẩn Quy tắc Excel dùng công thức Excel 2016, sheet Tổng hợp đăng ký ở Lịch dự kiến và báo cáo 3 sheet (Tổng hợp công, Tổng hợp CT ĐT, Chi tiết).
2. Trình duyệt tải riêng gói exceljs + fflate khi bấm Nhập hoặc Xuất Excel, hoạt động độc lập cả khi máy Solver tắt. Worker kiểm tra lại toàn bộ cơ cấu ngày, nhân sự, mã ca, quyền và quy tắc vận hành trước khi lưu D1. Tệp nhập tối đa 5 MB (giải nén tối đa 30 MB); tệp gốc từ 1 MB trở xuống được lưu kèm lịch sử để Admin tải lại. Các lỗi mức Bắt buộc có thể được Admin tích duyệt ngoại lệ kèm lý do ngay trong hộp thoại kiểm tra hiện có; mỗi ngoại lệ khóa theo chữ ký SHA-256 của tháng, phiên bản quy tắc, ngày, ca, lỗi và đúng nhóm nhân sự trực/phụ trách/gối ca liên quan, tự mất hiệu lực nếu lịch hoặc quy tắc đổi làm sai lệch phạm vi đã duyệt, và được bảo toàn khi công bố, hoàn tác hoặc thu hồi công bố về lịch khớp chữ ký.
3. Thêm frontend/src/excel.ts, cloud/src/services/review.js, cloud/src/repositories/board-edit.js và cloud/tests/excel.test.js. Cập nhật frontend/src/{api.ts,types.ts}, views/{MonthlyView,ReportsView}.vue, components/operations/{CalendarBoard,ReviewDialog,HistoryDialog}.vue, frontend/tests/planning.mjs và cloud/src/{routes/planning.js,routes/catalog.js,repositories/boards.js,repositories/publication.js,repositories/month-view.js}.
4. Kiểm thử local đạt 61/61 trong bộ cloud test (bao gồm kiểm thử giao diện ReviewDialog/HistoryDialog), thêm 2 bài Vue UI (accountUi, policyUi), 5/5 bài test_excel_checks.py gốc của V9 chạy trực tiếp trên tệp V10 xuất ra và đối chiếu chéo hai chiều lịch + báo cáo V9/V10 đạt 0 sai lệch.
5. Build Vue TypeScript + Vite thành công (tách riêng chunk Excel tải chậm). Wrangler deploy --dry-run đóng gói Worker đạt (238,58 KiB / gzip 54,27 KiB).
6. Không tạo migration mới. Tận dụng operation_events (changes JSON lưu kèm exceptions, filename, file_data), operation_requests và month_records hiện có.
7. Chưa deploy Cloudflare và chưa bật đổi ca cho nhân viên trên dữ liệu năm thật trước khi xác minh tính ổn định ID nhân sự xuyên năm. Tệp nhập trên 1 MB vẫn nhập đầy đủ lịch và nhật ký nhưng không lưu nhị phân tệp gốc trong D1.
8. Chạy demo:solver, sau khi có lịch Công bố tạm vào Lịch dự kiến bấm Xuất Excel, mở sửa thử tạo thiếu ĐĐVPT hoặc gối ca, bấm Nhập lịch lãnh đạo, tích duyệt từng ngoại lệ kèm lý do rồi Công bố chính thức; kiểm tra Lịch sử tháng để xem lý do duyệt, tải lại tệp gốc và thử sửa thêm một ô vi phạm mới để xác nhận hệ thống yêu cầu duyệt lại. Vào Thống kê bấm Xuất Excel kiểm tra đủ 3 sheet.
9. Nghiệm thu trực quan trên trình duyệt local trước khi kiểm tra môi trường Cloudflare và phê duyệt triển khai.

## Excel V9 và ngoại lệ vận hành

1. Đã đối chiếu reader, writer, styles, schedule_checks/excel và reports của V9 cùng luồng kiểm tra V8.
2. Nhập vào lịch dự kiến sau công bố tạm. Worker kiểm tra mã ca và cơ cấu. Admin chọn từng lỗi bắt buộc và ghi lý do. Lịch thay đổi làm sai khác điều kiện đã duyệt phải kiểm tra lại.
3. frontend/src/excel.ts và api.ts xử lý Excel, package.json và lockfile thêm ExcelJS, fflate. types.ts, MonthlyView, ReportsView, CalendarBoard, ReviewDialog và HistoryDialog phục vụ xuất nhập và duyệt. Worker sửa routes/planning, routes/catalog, repositories/boards, board-edit, month-view, publication và services/review. cloud/tests/excel.test.js kiểm thử tích hợp.
4. 60 kiểm thử backend, 2 Vue, 1 chuỗi Solver và 5 kiểm thử V9 với tệp V10 đều đạt. Tổng 68 PASS, 0 FAIL. Đọc chéo tệp tháng 2 năm nhuận khớp cả ba sheet.
5. Build Vue và Worker dry-run đạt. Gói Excel tải riêng khoảng 283 KB gzip.
6. Dùng operation_events và month_versions, giữ nguyên schema. Chưa triển khai remote.
7. Tệp nhập tối đa 5 MB, sau giải nén tối đa 30 MB. Tệp gốc chỉ lưu đến 1 MB. Chưa nghiệm thu trực tiếp bằng Excel desktop. Quyền nhân viên đổi ca thực tế còn chờ xác minh ID.
8. Thử Xuất Excel, thay ca, Nhập lịch lãnh đạo và kiểm tra ngoại lệ trong hộp thoại trước khi công bố.
9. Kiểm tra bản in A3 và lịch sử duyệt trước khi triển khai. Xuất JSON năm lưu lịch nền, không sao lưu toàn bộ lịch sử vận hành.


## Nhóm KHÁC trên lịch V10

1. **Đối chiếu V8**. Trong autoshift_web/catalog.py, hồ sơ độc lập có thể nằm ngoài danh sách xếp ca. autoshift/domain/employee.py loại INACTIVE. Vì vậy không tự chuyển toàn bộ INACTIVE sang OTHER.
2. **Cách hoạt động**. Nhóm Khác theo tháng hiệu lực trong personnel_changes. Hồ sơ mới không vào Solver. Chuyển người đang đi ca sang Khác sau Annual vẫn chờ Replan với trạng thái INACTIVE ở đầu vào Solver. Lịch Khác ghép khi đọc, tách trước khi kiểm tra và lưu phiên bản ca. Không sửa Python.
3. **Tệp thay đổi** trong các thư mục sau
   - cloud/src/services/{personnel,staffing}.js và cloud/src/repositories/{personnel,personnel-edit,solver}.js xử lý hình thức, ngày hiệu lực và dữ liệu Replan.
   - cloud/src/repositories/{other,month-view,boards,board-edit,publication}.js xử lý hiển thị, ghi chú, sửa ô, công bố và thu hồi.
   - frontend/src/{types.ts,state.ts,style.css,excel.ts}, components/{ScheduleGrid,ShiftLegend,operations/CalendarBoard}.vue và views/{PersonnelView,OvertimeView}.vue xử lý lựa chọn, màu trắng, thứ tự, mã và công thức Excel. Không đưa Khác vào tăng ca.
   - cloud/tests/{excel.test,solver-pipeline}.js kiểm tra API, Excel và Solver. cloud/tools/import-v8.js bỏ qua hai cột chỉ có tại V10.
4. **Kiểm thử local**. npm.cmd test đạt 63/63 sau khi sửa lỗi đọc cột mới từ V8. npm.cmd run test:solver đạt 1/1 với Annual, Year Balance, Replan, Repair và Tết Repair. Tổng 64 PASS, 0 FAIL. Tết Repair hợp lệ nhưng còn chênh lệch (RESIDUAL_REMAINS).
5. **Build**. npm.cmd run build đạt. Vite cảnh báo gói Excel tải khi cần khoảng 964 kB trước gzip. git diff --check đạt trong phạm vi sửa.
6. **D1**. cloud/migrations/0010_other_calendar.sql thêm other_proposed và other_official vào operation_months để giữ mã và ghi chú khi thay phiên bản lịch ca, kèm chỉ mục ngày hiệu lực. Đã chạy trên D1 test, chưa chạy remote.
7. **Giới hạn**. Chưa nghiệm thu trực quan trên trình duyệt và Excel desktop. JSON năm không sao lưu lịch vận hành Khác. Ô trống theo quy ước OFF. Không hoạt động ở đây là trạng thái lịch, không tự khóa tài khoản.
8. **Nghiệm thu**. Trong Nhân sự chọn Khác từ đầu tháng. Mở lịch dự kiến có bản tạm, kiểm tra nhóm cuối nền trắng. Sửa CT hoặc ĐT kèm ghi chú, xuất Excel, sửa một ô khác thành T và nhập lại. Kiểm tra số ca giữ nguyên, công bố và xem lại lịch chính thức. Thử chuyển sang Không hoạt động từ tháng sau và kiểm tra tháng trước.
9. **Tiếp theo**. Nghiệm thu local trước khi áp dụng migration và triển khai Worker cùng frontend.


### Cập nhật công hành chính và nghỉ phép

1. V8 tính một công cho T của nhóm ADMIN và cho CT, ĐT theo autoshift/metrics/credit.py.
2. KHÁC mặc định T từ thứ Hai đến thứ Sáu trừ lễ, ngày còn lại OFF. Ô đã lưu ưu tiên hơn mặc định. P là nghỉ phép hưởng một công, không cần ghi chú, không tính trực hoặc OT ca.
3. Các tệp đã cập nhật
   - cloud/src/repositories/{other,boards,month-view,year-data,board-edit}.js áp dụng lịch hành chính khi đọc và giữ OFF tường minh.
   - cloud/src/services/{operations,statistics,reports,review}.js tính công, kiểm tra mã, chặn đổi ca của nhóm Khác.
   - frontend/src/{types.ts,state.ts,excel.ts}, components/{ShiftLegend,StatisticsTable,operations/CalendarBoard}.vue và views/ReportsView.vue hiển thị và nhập xuất P.
   - cloud/tests/{excel.test,solver-pipeline}.js kiểm tra ngày lễ, cuối tuần, P, OFF, công và quy trình Solver.
4. Kiểm thử local đạt 64/64 với npm.cmd test và 1/1 với npm.cmd run test:solver. Tổng 65 PASS, 0 FAIL. Tết Repair còn chênh lệch dù lịch hợp lệ.
5. Build frontend đạt, Vite cảnh báo gói Excel khoảng 964 kB. Git diff --check đạt với mã và test.
6. Dùng migration 0010 đã có, không thêm cột. Chưa deploy.
7. P dùng tại Sửa ô và Excel, không đưa vào đăng ký Repair. Công năm của hai nhóm đi ca vẫn theo lịch năm và Repair đã chốt. Nhóm Khác lấy lịch chính thức nếu có, nếu chưa thì lấy dự kiến. Dữ liệu cũ không lưu phân biệt OFF với ô chưa nhập của nhóm Khác, cần đối chiếu các ngày nghỉ trước nâng cấp.
8. Nghiệm thu bằng cách đổi T sang P, tổng công giữ nguyên. Đổi P sang OFF, tổng công giảm một. Tải lại, xuất nhập Excel và đối chiếu lịch chính thức.
9. Kiểm tra thực tế trên trình duyệt và Excel desktop trước khi triển khai Cloudflare.


### Ca phụ cho nhóm KHÁC

1. V8 dùng DUTIES trong autoshift_web/operations/codes.py và monthly_totals trong schedules.py để tách 1,3 thành hai công.
2. Quản lý có thể nhập 1, 2, 3 và 1,3 cho KHÁC. Ca phụ chỉ tính công cá nhân, không tính OT ca, định biên, gối ca hoặc ĐĐVPT. Vẫn chặn đổi ca và đăng ký ca.
3. frontend/src/components/operations/CalendarBoard.vue dùng chung danh sách mã. frontend/src/types.ts nhận ca kép. frontend/src/excel.ts giữ ô KHÁC dạng văn bản. cloud/src/repositories/board-edit.js bỏ giới hạn riêng, giữ kiểm tra mã chung. cloud/src/services/statistics.js cộng từng ca vào công tháng và năm. cloud/tests/excel.test.js và cloud/tests/solver-pipeline.js kiểm tra nhập xuất, công bố và thống kê.
4. D1 local và ứng dụng đạt 64/64. Tích hợp Annual, Year Balance, Replan, Repair và Tết Repair đạt 1/1. Tổng 65 PASS, 0 FAIL. Tết Repair vẫn có chênh lệch còn lại.
5. Build đạt, Vite cảnh báo gói Excel khoảng 964 kB. Git diff --check đạt.
6. Không cần migration mới. Không sửa Solver.
7. Kiểm tra XLSX tự động bằng ExcelJS, chưa nghiệm thu trên Excel desktop hoặc trình duyệt. Chưa push hay deploy bản ca phụ.
8. Xuất lịch dự kiến, sửa một dòng KHÁC thành 1, 2, 3 và 1,3 trên bốn ngày, giữ nguyên thứ tự dòng. Nhập lại và công bố. Bốn ô cho 5 công, gồm 2 đêm, 1 ngày, 2 chiều. Các dòng kiểm tra ca phải giữ nguyên.
9. Nghiệm thu bằng mẫu lịch thực tế trước khi triển khai.


## Theo dõi CT – ĐT trên V10

### 1. Nghiệp vụ đối chiếu

Giữ mã CT, DT, BKD, quy trình đăng ký theo khoảng ngày, Repair, sửa ô, công bố, thu hồi và ba trang tính Excel hiện tại. Không thêm mã ca NN. Thông tin nước ngoài đi kèm ô lịch. Không đổi mã nguồn Python, quy tắc tính công, OT hoặc đổi ca trong phần nâng cấp này.

### 2. Cách theo dõi

- Trong đăng ký hoặc Sửa ô, chỉ CT và ĐT có ô Nước ngoài. Dữ liệu mới từ giao diện mặc định trong nước. Dữ liệu cũ thiếu thông tin là Chưa phân loại. Khi nhập lịch Excel, ô giữ nguyên người, ngày và mã giữ phân loại hiện có. Ô CT/ĐT mới khớp đăng ký dùng phân loại đăng ký. Không suy đoán quốc gia từ nội dung Excel.
- API GET /api/work-events dùng quyền xem báo cáo của admin và employee. POST chỉ dành cho admin, dùng CSRF, kiểm tra phiên bản, ghi theo batch và lưu nhật ký. Các thao tác add, edit, merge, split, delete và undo chỉ tác động dữ liệu thống kê.
- Mỗi lần tải, backend ghép lịch đã công bố với chỉnh sửa hiện hành và ô KHÁC. Đợt của một người gồm các ngày liên tiếp cùng mã, phạm vi và nội dung chuẩn hóa. Chỉ tự ghép nhiều người khi nội dung không rỗng và mọi tiêu chí kể cả khoảng ngày khớp. Trường hợp gần nhau về thời gian và nội dung được gợi ý để quản lý quyết định.
- Khi công bố lại, liên kết đã xác nhận được đối chiếu theo người, ngày, loại, phạm vi và nội dung nguồn. Ô không còn khớp được tính lại theo lịch mới. Khi thu hồi, dữ liệu chính thức của tháng rời báo cáo. Khai báo thủ công trùng ngày cùng người nhường ưu tiên cho lịch chính thức và có cảnh báo.
- Đếm ngày theo khoảng lọc, mỗi người một lượt mỗi sự kiện theo năm bắt đầu tham gia, kể cả sự kiện qua giao thừa. Thẻ đầu bảng đếm sự kiện, dòng cá nhân đếm số lần người đó tham dự. NN là nước ngoài, TN là trong nước, dấu hỏi là chưa phân loại.

### 3. File cần biết

- cloud/migrations/0011_work_events.sql và cloud/tools/import-v8.js thêm dữ liệu phân loại và giữ khả năng nhập SQLite V8 cũ.
- cloud/src/repositories/{registrations,boards,board-edit,publication,other}.js và cloud/src/services/{operations,review}.js đọc, lưu và hoàn tác phân loại trong đường xử lý lịch sẵn có.
- cloud/src/routes/catalog.js phân quyền API. cloud/src/repositories/work-events.js đối chiếu hồ sơ, tạo sự kiện từ lịch và lưu quyết định quản lý.
- frontend/src/types.ts và frontend/src/components/operations/{CalendarBoard.vue,ChangeList.vue,RegistrationDialog.vue,registrations.ts} hiển thị checkbox, ghi chú và thay đổi.
- frontend/src/views/ReportsView.vue gắn mục Theo dõi CT – ĐT cạnh Tổng hợp công và Chi tiết. frontend/src/work-events.ts tính ma trận và gợi ý. frontend/src/components/{WorkTracking,EventManager}.vue hiển thị bộ lọc, cột cố định và quản lý.
- cloud/tests/{work-events.test.js,v8-db.test.js,excel.test.js,solver-pipeline.js} kiểm tra phân quyền, lịch sử, gộp, tách, khoảng ngày, nhập lịch, nhóm Khác, danh tính và Solver.
- README.md ghi hướng dẫn. Thư mục làm việc còn có thay đổi ca phụ của đợt trước, gồm cloud/src/services/statistics.js và frontend/src/excel.ts.

### 4. Kết quả test local

Trong cloud chạy npm.cmd test đạt 67/67. npm.cmd run test:solver đạt 1/1 với Annual, Year Balance, Replan, Repair, Tết Repair và kiểm định JSON. Tổng 68 PASS, 0 FAIL. Tết Repair hợp lệ nhưng còn chênh lệch RESIDUAL_REMAINS.

### 5. Build và giao diện

Trong frontend chạy npm.cmd run build thành công. Vite cảnh báo gói Excel tải riêng khoảng 964 kB trước gzip. Trên Chrome headless với D1 giả lập, đã kiểm tra thêm sự kiện 2024 khi chỉ có lịch 2027, bảng 4 sự kiện, gộp còn 3, tách thành 4 và hoàn tác về 3. Kiểm tra cuộn ngang 5 cột cố định trên desktop, giữ tên trên màn hình 390 px. Đăng ký ĐT nước ngoài, Repair, công bố, kiểm tra Sửa ô ở cả hai lịch và ma trận cho kết quả 1 ngày, 1 đợt, 1 lượt NN. BKĐ không hiện checkbox.

### 6. D1

Migration 0011 chạy sau 0010, thêm registrations.abroad (NULL, 0, 1). Phần sửa tay dùng _abroad trong JSON của lịch và abroad trong ô KHÁC. work_events lưu khai báo và các phiên bản quyết định quản lý. work_event_members lưu khóa người, khoảng tham gia, nguồn và thông tin đối chiếu. Sự kiện tự nhận diện chưa xác nhận được tính khi đọc, không sao chép lịch sang bảng mới. Hoàn tác đánh dấu thao tác gần nhất của toàn hệ thống. Chỉ thử trên D1 local mới, chưa triển khai remote.

### 7. Giới hạn

- Chỉ ghép qua năm khi ID và họ tên chuẩn hóa cùng khớp. Trùng tên khác ID hoặc trùng ID khác tên sẽ tách riêng và cảnh báo. Chức danh lấy từ hồ sơ gần nhất. Đã thử dữ liệu tổng hợp, chưa xác minh nhân sự thật. Trùng cả tên lẫn ID vẫn cần kiểm tra thực tế.
- Sự kiện thủ công sử dụng nhân sự đã có trong danh mục. Khoảng khai báo tối đa 366 ngày. Mỗi người chỉ được tính một hoạt động trong một ngày. Gộp yêu cầu cùng loại và phạm vi. Muốn sửa riêng một phần của sự kiện hỗn hợp thì tách trước.
- Lịch chính thức là nguồn ngày và thành viên. Chỉnh tên, loại, phạm vi trong quản lý chỉ thay đổi báo cáo mới. Không nhập/xuất Excel riêng. Tải lại mục theo dõi để xem thay đổi từ phiên khác.

### 8. Nghiệm thu

1. Chạy npm.cmd run demo:solver trong cloud, dùng địa chỉ loopback được in ra. Dữ liệu demo tạm thời. Chạy và áp dụng Annual để có lịch nền.
2. Thử BKĐ, CT, ĐT. Đăng ký nhiều ngày, tích Nước ngoài, chạy Repair và công bố tạm. Kiểm tra Sửa ô, nhập lại lịch và công bố chính thức.
3. Mở Thống kê → Theo dõi CT – ĐT. Kiểm tra lọc năm, người, chức danh, loại và phạm vi. Đối chiếu ô NN, TN, dấu hỏi và số đợt. Xem số ngày ở Chi tiết.
4. Với admin, thêm sự kiện năm cũ, chọn hai người có ngày tham gia khác nhau. Gộp hai sự kiện cùng loại và phạm vi, tách theo ngày hoặc thành viên, thử sửa, xóa thủ công, hoàn tác. Kiểm tra mã ca không thay đổi.
5. Thu hồi và công bố lại. Kiểm tra chỉ những ngày phù hợp trở về nhóm đã xác nhận. Tài khoản nhân viên xem được báo cáo nhưng không có nút quản lý.

### 9. Bước tiếp theo

Nghiệm thu bằng tình huống nghiệp vụ đại diện và xác nhận quy tắc nhận diện xuyên năm trước khi cân nhắc triển khai Cloudflare.


### Thu gọn bảng Theo dõi CT – ĐT

Đã bỏ tab Tổng hợp CT và ĐT cùng mã sắp xếp riêng trong ReportsView.vue. Giữ số ngày ở Chi tiết, file Excel V9 vẫn có ba trang tính. WorkTracking.vue chỉ hiển thị số đợt CT và ĐT. Cột họ tên và chức danh có chiều rộng tối thiểu tương ứng 170 px và 114 px, tự mở rộng theo nội dung và luôn giữ một dòng. Hai cột Công tác và Đào tạo chỉ ghi số lần tham gia. Không sửa API hay D1 trong lần tinh chỉnh này.

Build đạt. Chạy work-events.test.js và excel.test.js đạt 10/10, không có lỗi. Đã bổ sung kiểm tra đếm một đợt nhiều ngày. Sau khi khôi phục chiều rộng, build đạt. Đã kiểm tra trên Chrome demo với một và năm sự kiện, tên và chức danh dài cùng thao tác cuộn ngang 400 px. Các cột cố định không chồng lên nhau.
