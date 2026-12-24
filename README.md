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

1. Đối chiếu excel/{reader,writer,styles}.py, schedule_checks/excel.py, reports.py và operations/{schedules,swaps}.py của V9. Giữ mẫu lịch A3 ngang, màu cuối tuần/ngày lễ/ô đổi, sheet ẩn Quy tắc Excel dùng công thức Excel 2016, sheet Tổng hợp đăng ký ở Lịch dự kiến.
2. Trình duyệt tải riêng gói exceljs + fflate khi bấm Nhập hoặc Xuất Excel, hoạt động độc lập cả khi máy Solver tắt. Worker kiểm tra lại toàn bộ cơ cấu ngày, nhân sự, mã ca, quyền và quy tắc vận hành trước khi lưu D1. Tệp nhập tối đa 5 MB (giải nén tối đa 30 MB); tệp gốc từ 1 MB trở xuống được lưu kèm lịch sử để Admin tải lại. Các lỗi mức Bắt buộc có thể được Admin tích duyệt ngoại lệ kèm lý do ngay trong hộp thoại kiểm tra hiện có; mỗi ngoại lệ khóa theo chữ ký SHA-256 của tháng, phiên bản quy tắc, ngày, ca, lỗi và đúng nhóm nhân sự trực/phụ trách/gối ca liên quan, tự mất hiệu lực nếu lịch hoặc quy tắc đổi làm sai lệch phạm vi đã duyệt, và được bảo toàn khi công bố, hoàn tác hoặc thu hồi công bố về lịch khớp chữ ký.
3. Thêm frontend/src/excel.ts, cloud/src/services/review.js, cloud/src/repositories/board-edit.js và cloud/tests/excel.test.js. Cập nhật frontend/src/{api.ts,types.ts}, views/{MonthlyView,ReportsView}.vue, components/operations/{CalendarBoard,ReviewDialog,HistoryDialog}.vue, frontend/tests/planning.mjs và cloud/src/{routes/planning.js,routes/catalog.js,repositories/boards.js,repositories/publication.js,repositories/month-view.js}.
4. Kiểm thử local đạt 61/61 trong bộ cloud test (bao gồm kiểm thử giao diện ReviewDialog/HistoryDialog), thêm 2 bài Vue UI (accountUi, policyUi), 5/5 bài test_excel_checks.py gốc của V9 chạy trực tiếp trên tệp V10 xuất ra và đối chiếu chéo hai chiều lịch + báo cáo V9/V10 đạt 0 sai lệch.
5. Build Vue TypeScript + Vite thành công (tách riêng chunk Excel tải chậm). Wrangler deploy --dry-run đóng gói Worker đạt (238,58 KiB / gzip 54,27 KiB).
6. Không tạo migration mới. Tận dụng operation_events (changes JSON lưu kèm exceptions, filename, file_data), operation_requests và month_records hiện có.
7. Chưa deploy Cloudflare và chưa bật đổi ca cho nhân viên trên dữ liệu năm thật trước khi xác minh tính ổn định ID nhân sự xuyên năm. Tệp nhập trên 1 MB vẫn nhập đầy đủ lịch và nhật ký nhưng không lưu nhị phân tệp gốc trong D1.
8. Chạy demo:solver, sau khi có lịch Công bố tạm vào Lịch dự kiến bấm Xuất Excel, mở sửa thử tạo thiếu ĐĐVPT hoặc gối ca, bấm Nhập lịch lãnh đạo, tích duyệt từng ngoại lệ kèm lý do rồi Công bố chính thức; kiểm tra Lịch sử tháng để xem lý do duyệt, tải lại tệp gốc và thử sửa thêm một ô vi phạm mới để xác nhận hệ thống yêu cầu duyệt lại. Trong Thống kê, kiểm tra các kỳ công, bộ lọc và nút Làm mới. Mục này chỉ hiển thị trên web, không xuất Excel.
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

## Chấm công tháng và trực lễ (V10, Admin)

### 1. Đối chiếu
V8 dùng công chuẩn trong cân đối năm và OT. Phân hệ này tính công riêng theo tháng từ lịch chính thức sau sửa của V10. Không cập nhật lịch, công chuẩn năm, OT, đổi ca hoặc thuật toán xếp lịch.

### 2. Cách hoạt động
- Số ô ca và dấu + phải bằng số ngày thứ Hai đến thứ Sáu trừ lễ, nghỉ bù trong tuần và P. Không có ca kép. 1, 2, 3 hiển thị C3, C2, C1. Ca 1,3 ưu tiên giữ 1. BKD được xử lý như OFF. Dấu + và L chỉ vào ngày thường. Chọn bù riêng nếu lễ trùng cuối tuần.
- Mỗi người có một L cho mỗi ngày lễ hoặc nghỉ bù trong tuần. L của người trực hoặc có P ưu tiên ngày gần kỳ lễ. Định biên tối thiểu theo ngày và ca. Để hạn chế phát sinh ca thiếu căn cứ, trần từng ca là số trực gốc hoặc mức tối thiểu nếu cao hơn. OTHER và chức danh KSTS, tập sự không được bố trí ca trực.
- Solver đưa ra đề xuất. Admin phải đối chiếu các thay đổi với hồ sơ thực tế trước khi xác nhận lưu hoặc xuất. Hệ thống không tự xác minh chứng từ. Kiểm tra lại ở Worker khi lưu. Bảng đêm lấy C3 sau cân đối. Trực lễ lấy ca gốc, kể cả ca kép và tăng cường, không lấy từ bảng cân đối.

### 3. Tệp thay đổi
- solver/attendance.py và solver/runner.py tạo mô hình CP-SAT riêng và điều phối qua runner hiện tại.
- cloud/src/repositories/attendance.js kiểm tra, đọc và lưu. cloud/src/repositories/solver.js nhận và trả việc. cloud/src/routes/planning.js kiểm tra quyền. cloud/src/routes/bootstrap.js tách việc chấm công khỏi màn hình kết quả xếp lịch.
- frontend/src/App.vue, state.ts, types.ts thêm điều hướng. views/AttendanceView.vue hiển thị và sửa. attendance.ts quy đổi và tổng hợp. attendance-excel.ts xuất hai mẫu. api.ts dùng chung tải file. frontend/tsconfig.json cho phép import TypeScript trực tiếp để dùng chung trong kiểm thử Node.
- cloud/tests/attendance.test.js, cloud/tests/v8-db.test.js và frontend/tests/planning.mjs kiểm tra Solver, D1, quyền, Excel và kết xuất Vue.

### 4. Kiểm thử local
Trong cloud, npm.cmd test đạt 73/73, lỗi 0. npm.cmd run test:solver đạt 1/1, lỗi 0 với Annual, Year Balance, Replan, Repair, Tết Repair. Kịch bản Tết Repair có RESIDUAL_REMAINS. Dữ liệu giả lập, D1 tạm.

### 5. Build
Trong frontend, npm.cmd run build thành công. Vite cảnh báo dung lượng ExcelJS, thư viện được tải khi cần xuất file.

### 6. Dữ liệu
cloud/migrations/0012_attendance.sql thêm một bảng attendance, khóa tháng, phiên bản chống ghi đè, cấu hình, bảng công cuối đã lưu và người cập nhật. D1 local mới cần chạy migration. Không có bước công bố. Kết quả Solver tạm trong jobs được dọn khi lưu hoặc chạy lại. Không có bảng riêng cho công lễ hoặc công đêm. Chưa triển khai remote.

### 7. Giới hạn
Chỉ lưu khi Admin bấm Lưu. Đổi tháng hoặc đóng trang trước khi lưu có thể mất chỉnh sửa. Tự động chấm tính lại từ lịch chính thức. Cần runner V10 đang chạy để tự động chấm. Giới hạn giải 20 giây, phân biệt hết thời gian với vô nghiệm. Chấm an toàn để sau. Kiểm thử Vue bằng renderer, chưa nghiệm thu trực quan trên trình duyệt hoặc bản in Excel. Biểu mẫu dựng lại từ mẫu đã cung cấp, không chép danh sách người thật.

### 8. Nghiệm thu
1. Đăng nhập Admin trên môi trường thử có tháng đã công bố. Chọn Chấm công, Cấu hình, chọn lễ và ngày bù. Đổi thứ tự ở Nhân sự → Sắp xếp. Tự động chấm rồi kiểm tra cột Lệch bằng 0 và rà ô vàng bằng cách di chuột xem mã gốc.
2. Thử sửa thiếu một công, Kiểm tra phải báo sai. Sửa lại, xác nhận Lưu, mở lại tháng và đối chiếu lịch chính thức. Xuất hai sheet thời gian và ca đêm, đối chiếu dấu + ca đêm với C3.
3. Chọn Chấm công lễ, đặt tên, thêm các ngày khác tháng trong năm, lấy lịch chính thức. Với 8 giờ mỗi ca, ca 1,3 phải ra 16 giờ. Sửa giờ, ghi chú, kiểm tra tổng ngày và tổng đợt. Mở Excel xem ba sheet, chỉ Trực ca điền sẵn nhân sự.

### 9. Bước tiếp theo
Nghiệm thu dữ liệu thử và xem trước bản in hai mẫu trước khi cân nhắc triển khai Cloudflare.

## Định danh nhân sự xuyên năm (0013)

### 1. Nghiệp vụ
V8 trong autoshift_web/profiles.py quản lý hồ sơ theo năm và tách thông tin liên hệ khỏi Solver. V10 giữ khóa (year, employee_id) của hồ sơ nhưng cấp một ID chung cho mỗi người.

### 2. Cách dùng và đồng bộ
- Trong Nhân sự → Thêm nhân sự, chọn Người mới hoặc chọn lại người đã có ở năm khác. ID chỉ đọc. Gợi ý lấy từ danh mục toàn hệ thống. Nếu hai Admin cùng lấy một ID mới, lần lưu sau bị từ chối, cần tải lại danh sách.
- ID và tên dùng chung. Đổi tên cập nhật tên hiển thị ở các hồ sơ năm và tài khoản liên kết, tăng profile_revision của hồ sơ bị đổi. Tên trên báo cáo lịch sử có thể đổi theo. Chức danh và email thông báo giữ riêng từng năm. Email Zero Trust, quyền, lịch và số công đã lưu không bị sửa theo tên.
- Muốn tạm ra khỏi ca nhưng vẫn làm việc thì dùng OTHER. Dùng INACTIVE khi không hoạt động. Đổi lại hình thức trên hồ sơ cũ khi quay lại trong năm. Áp dụng Replan khi có thay đổi đang chờ. Không suy ra tình trạng đăng nhập từ INACTIVE nội bộ của Solver.

### 3. Tệp chính
- cloud/migrations/0013_employees.sql thêm danh mục, ràng buộc và chuyển khóa thành viên CT–ĐT sang ID.
- cloud/src/repositories/personnel.js, personnel-edit.js, accounts.js bảo vệ thao tác tạo, liên kết và cập nhật. work-events.js dùng ID ổn định. cloud/tools/import-v8.js bổ sung định danh khi V8 chỉ có tên trong context.
- frontend/src/views/PersonnelView.vue và frontend/src/types.ts bổ sung lựa chọn trong form cũ. frontend/tests/planning.mjs kiểm tra form.
- cloud/tests/employee-migration.test.js và cloud/tests/personnel-edit-db.test.js kiểm tra dữ liệu cũ, lỗi trùng ID, sửa tên, quyền liên kết và hiệu lực theo tháng.

### 4. Kiểm thử
npm.cmd test tại cloud đạt 76/76, lỗi 0. npm.cmd run test:solver đạt 1/1 gồm Annual, Year Balance, Replan, Repair, Tết Repair và kiểm tra khôi phục snapshot. Tết Repair trả RESIDUAL_REMAINS trong kịch bản thử. Đã chạy lại ca tích hợp xuyên năm sau khi bổ sung kiểm tra INACTIVE và đổi tên qua API hồ sơ. npm.cmd run test:accounts tại frontend đạt với Vue renderer.

### 5. Build
npm.cmd run build tại frontend thành công. Vite còn cảnh báo kích thước thư viện ExcelJS.

### 6. Migration và an toàn dữ liệu
Chạy theo thứ tự migration đến 0013. Chỉ thêm employees(employee_id, employee_code, name) cho định danh. employee_code để trống nếu không dùng. Giữ các bảng cũ, dùng trigger để đồng bộ và kiểm tra liên kết. Không đổi thuật toán Solver.
Đã kiểm tra migration trên D1 local tạm và nâng cấp schema cũ bằng SQLite giả lập. Trước khi triển khai thật cần sao lưu, đối chiếu ID, tên, tài khoản, khóa sự kiện trên bản sao. Nếu cùng ID mang nhiều tên giữa các hồ sơ, liên kết tài khoản không khớp hoặc có nhiều tài khoản cho một ID thì dừng để đối chiếu. Không tự ghép người theo tên.

### 7. Giới hạn
Không phát hiện chắc chắn hai người trùng cả ID lẫn tên trong dữ liệu cũ. Không tự hợp nhất người có nhiều ID. ID cố định không thay thế việc đối chiếu danh tính trước khi mở quyền đổi ca thật. Chưa kiểm tra dữ liệu thật, chưa deploy. Giữ giới hạn thêm trực tiếp người đi ca trong năm đã khóa, hiệu lực đầu tháng và thao tác khóa tài khoản riêng.

### 8. Nghiệm thu
Tạo hai năm thử ở trạng thái nháp, thêm người vào năm đầu và chọn lại ở năm sau. Kiểm tra cùng ID, chỉ một tài khoản. Đặt chức danh khác nhau, nhập CT thủ công, đổi tên ở năm sau rồi xem lại cả hai năm và CT–ĐT. Chuyển OTHER sang INACTIVE rồi trở lại OTHER ở hai tháng khác nhau. Kiểm tra tháng trước, trong và sau thay đổi.

### 9. Tiếp theo
Nghiệm thu dữ liệu thử và rà soát xung đột trên bản sao được phép sử dụng trước khi nâng cấp D1 thật.

## Tự động kế thừa nhân sự khi tạo năm nháp

1. V8 giữ hồ sơ riêng từng năm. V10 dùng chung ID, tên và tài khoản. Khi tạo năm không nhập tệp, lấy nhân sự đã có hiệu lực ngày 31/12 năm liền trước.
2. Kế thừa SHIFT và ADMIN cùng các quyền đi ca, phụ trách, hỗ trợ. OTHER được ghi nhận riêng từ 01/01 và không vào Solver. Bỏ qua INACTIVE và thay đổi còn chờ Replan. Giữ chức danh, email nhận thông báo và tùy chọn nhận mọi thông báo đổi ca. Không sao chép lịch, đăng ký, OT, chấm công hay công chuẩn. Năm kế thừa từ demo vẫn là demo.
3. cloud/src/index.js điều phối API tạo năm. cloud/src/repositories/context.js chuẩn bị nhân sự và ghi cùng giao dịch D1 với dữ liệu năm. frontend/src/views/AnnualView.vue cập nhật hướng dẫn trong hộp thoại cũ. cloud/tests/personnel-edit-db.test.js kiểm tra chuyển năm.
4. npm.cmd test trong cloud đạt 77/77, lỗi 0, gồm năm nhuận 366 ngày, thiếu năm trước, tạo trùng, giữ ID và tài khoản, thay đổi chức danh độc lập, loại người nghỉ và không áp dụng trước Replan.
5. npm.cmd run build trong frontend đạt, còn cảnh báo dung lượng ExcelJS.
6. Không thêm migration. Cần schema đến 0013.
7. Chỉ khởi tạo một lần. Năm đã tạo không tự cập nhật khi hồ sơ năm trước thay đổi. Nếu thiếu năm liền trước thì tạo nháp trống. Nhập JSON vẫn dùng dữ liệu trong tệp.
8. Nghiệm thu bằng cách tạo năm kế tiếp không chọn tệp, đối chiếu Nhân sự tháng 01 với tháng 12 cũ. Sửa chức danh năm mới và kiểm tra năm cũ vẫn giữ chức danh cũ.
9. Kiểm tra các thay đổi đang chờ Replan trước khi tạo năm. Cấu hình giờ ca, công chuẩn và định biên cho năm mới trước khi chạy Annual.

## Thứ tự hiển thị theo năm (0014)

1. V8 quản lý lịch theo mã nhân sự. Thứ tự quản lý mới tách khỏi ID, dữ liệu Solver và thứ tự bảng lịch trực.
2. Admin vào Nhân sự → Sắp xếp, kéo thả hoặc dùng mũi tên rồi Lưu thứ tự. Hộp thoại dùng toàn bộ hồ sơ của năm kể cả khi bảng đang lọc. Worker kiểm tra đủ ID, từ chối danh sách lỗi thời, ghi nhật ký và cập nhật trong cùng giao dịch. Không tăng generation hoặc sửa mã công.
3. Các tệp chính được cập nhật theo chức năng
   - cloud/src/routes/catalog.js và repositories/personnel.js kiểm tra và lưu thứ tự. repositories/context.js kế thừa khi tạo năm. cloud/tools/import-v8.js tương thích schema V8.
   - cloud/src/repositories/year-data.js, work-events.js, attendance.js và cloud/src/services/reports.js áp dụng cho thống kê và chấm công.
   - frontend/src/views/PersonnelView.vue, AttendanceView.vue, frontend/src/types.ts, attendance.ts, work-events.ts xử lý giao diện và sắp xếp. Bỏ thứ tự riêng trong cấu hình chấm công.
   - frontend/tests/planning.mjs và cloud/tests/{attendance.test.js,v8-db.test.js} kiểm tra giao diện, API, kế thừa, bảng và Excel.
4. npm.cmd test trong cloud đạt 77/77, lỗi 0. npm.cmd run test:accounts trong frontend đạt với Vue renderer, gồm kéo thả và mũi tên. Kiểm tra lại tệp Excel thời gian, đêm, lễ và lịch chính thức bằng ExcelJS.
5. npm.cmd run build đạt. Vite cảnh báo kích thước gói ExcelJS.
6. cloud/migrations/0014_display_order.sql thêm employee_profiles.display_order. Khởi tạo theo ID, hồ sơ mới mặc định cuối danh sách. Không tạo bảng mới. Mới áp dụng D1 local tạm.
7. Theo dõi CT–ĐT lấy thứ tự của năm cuối khoảng lọc. Người thiếu hồ sơ năm đó xếp cuối theo ID. Mở lại bảng công cũ sẽ dùng thứ tự năm, bỏ qua thứ tự tháng cũ. Năm đã tạo giữ thứ tự riêng.
8. Nghiệm thu bằng cách đưa người ID lớn lên đầu, lưu và mở lại Nhân sự, Thống kê, Chấm công. So sánh Excel chấm công với Excel lịch chính thức. Kiểm tra lịch trực vẫn giữ nhóm và ID như trước.
9. Nghiệm thu thao tác kéo thả trên trình duyệt trước khi triển khai remote.

## Tinh gọn thao tác lịch

1. Giữ quy trình đổi ca, sửa mã và kiểm tra trước khi lưu của V10. Mã 1,3 vẫn hợp lệ.
2. Trên lịch dự kiến đủ điều kiện hoặc lịch chính thức, bấm ô để xem thao tác được phép. Đổi ca chọn sẵn ô đầu. Sửa ô mở lại biểu mẫu hiện có. Đăng ký vẫn theo luồng cũ.
3. frontend/src/components/operations/CalendarBoard.vue quản lý thao tác và chú thích. ScheduleGrid.vue và Modal.vue truyền vị trí ô và đặt hộp thoại. views/MonthlyView.vue bỏ nút Cấu hình, views/AnnualView.vue sửa tiêu đề, App.vue đổi biểu tượng Chấm công. frontend/tests/planning.mjs thêm cellActionsUi.
4. Vue renderer chạy 4 tình huống đạt 4, lỗi 0, gồm Admin ở hai lịch, nhân viên và người xem.
5. Build frontend thành công, còn cảnh báo kích thước ExcelJS. Git diff --check đạt.
6. Không thay đổi D1, API hay Solver.
7. Chưa kiểm tra trực quan vị trí hộp thoại trên trình duyệt.
8. Bấm ô ở sát mép bảng, kiểm tra đóng bằng Esc, chọn Đổi ca và thử mở Sửa ô ở một ngày CT.
9. Nghiệm thu giao diện trước khi triển khai.

## Chạy Solver Windows
Nhấp đúp Chay_Solver.bat trong thư mục gốc V10. Giữ cửa sổ mở khi muốn nhận việc. Nếu Access yêu cầu đăng nhập, hoàn tất trên trình duyệt bằng tài khoản Solver. Đợi thông báo kết nối rồi chạy tác vụ trên web. Dùng Ctrl+C khi không còn việc đang chạy.

BAT ưu tiên solver/cloudflared.exe, sau đó PATH, cuối cùng là bản sẵn có trong C:/AutoShift_v9/.local. Cần Python với OR-Tools trong môi trường hiện tại hoặc .venv. Không ghi JWT vào BAT. cloudflared quản lý phiên của người dùng trên máy. Khi Access chuyển về đăng nhập hoặc trả 401, runner lấy lại JWT và CSRF rồi thử lại đúng yêu cầu một lần. Nếu đăng nhập thất bại hoặc quá 180 giây, runner dừng. Không thử lại lỗi 403 hoặc yêu cầu ghi chưa rõ kết quả.

Trong PowerShell, chạy `./Chay_Solver.bat --check` nếu chỉ cần kiểm tra kết nối. Kiểm thử ngoại tuyến trong thư mục solver bằng `python -B -m unittest test_runner_access`.

## Kiểm tra Solver trên Cloudflare Access
Runner V10 khai báo User-Agent AutoShift-Solver/10. Trên workers.dev, mã 1010 có thể xuất hiện với User-Agent mặc định của urllib trước khi yêu cầu tới Worker.

Trong PowerShell ở thư mục V10, dùng cloudflared đã cài (hoặc đường dẫn đầy đủ) để cấp phiên cho đúng ứng dụng. Không dán JWT vào lệnh hoặc ghi ra log.

```powershell
$url = "https://lichtruc.nsmo.workers.dev"
cloudflared access login $url | Out-Null
$env:AUTOSHIFT_ACCESS_JWT = cloudflared access token --app=$url
python -B .\solver\runner.py --url $url --check
```

Kiểm tra gọi /api/auth/me và heartbeat chỉ đọc. Khi báo Solver access OK, bỏ --check để chạy nhận việc. Nếu đổi ứng dụng hoặc hết phiên, đăng nhập và gán lại biến trong cùng cửa sổ PowerShell. Khi dừng, có thể xóa biến bằng Remove-Item Env:AUTOSHIFT_ACCESS_JWT. Không tắt CSRF hay bỏ điều kiện SOLVER_EMAIL.

## Thông báo đổi ca qua Gmail cá nhân · V10

### Kết nối lần đầu

Chỉ thực hiện khi đã duyệt triển khai Worker. Dùng Gmail được phép gửi thông tin lịch trực của đơn vị. Không gửi mật khẩu, client secret hoặc token qua chat, không ghi vào Git, log, D1 hay wrangler.json.

1. Trong [Google Cloud Console](https://console.cloud.google.com/), tạo hoặc chọn dự án, bật Gmail API. Trong Google Auth Platform, thiết lập Branding và Audience loại External cho Gmail cá nhân. Chỉ cấp phạm vi `https://www.googleapis.com/auth/gmail.send`. Để dùng lâu dài, chuyển ứng dụng sang Production trước khi cấp quyền. Google có thể yêu cầu xác minh. Với ứng dụng External ở Testing, [refresh token Gmail hết hạn sau 7 ngày](https://developers.google.com/identity/protocols/oauth2#expiration).
2. Tạo OAuth client loại Web application, đặt Authorized redirect URI là `https://developers.google.com/oauthplayground`. Mở [Google OAuth Playground](https://developers.google.com/oauthplayground/), bấm bánh răng, chọn **Use your own OAuth credentials**, nhập Client ID và Client Secret của dự án. Chọn Offline và yêu cầu Consent. Nếu dùng thông tin mặc định của Playground thì token có thể bị thu hồi sau 24 giờ.
3. Nhập đúng phạm vi gmail.send ở trên, chọn Authorize APIs, đăng nhập đúng Gmail gửi và đồng ý. Chọn Exchange authorization code for tokens. Lấy **Refresh token**, tránh nhầm với Access token ngắn hạn.
4. Vào Cloudflare Workers & Pages, chọn đúng Worker, Settings → Variables and Secrets. Đặt bốn [Secret](https://developers.cloudflare.com/workers/configuration/secrets/) dưới đây. Việc lưu thay đổi trên Cloudflare có thể tạo bản triển khai mới.

| Secret | Giá trị |
|---|---|
| GMAIL_SENDER | Địa chỉ @gmail.com đã cấp quyền, hiển thị cho Admin và người nhận thư |
| GMAIL_CLIENT_ID | OAuth Client ID |
| GMAIL_CLIENT_SECRET | OAuth Client Secret |
| GMAIL_REFRESH_TOKEN | Refresh token của cùng client và Gmail |

5. Sau khi triển khai V10 và kiểm tra Cron Trigger mỗi phút, Admin vào **Cấu hình → Thông báo email**. Lưu tên hiển thị và tùy chọn kèm liên kết. Bấm **Gửi thử đến Gmail gửi** khi thông báo vẫn tắt. Kiểm tra thư đã gửi, hộp thư đến và thư rác. Chỉ bật gửi tự động sau khi đã kiểm tra địa chỉ nhận ở Nhân sự. Nếu Google thu hồi quyền, cấp lại và thay secret tương ứng.

### Nghiệp vụ và nghiệm thu

- Đối chiếu V8 ở autoshift_web/operations/swaps.py, notifications/outbox.py, templates.py, mailer.py và profiles.py. V10 chỉ tạo thư khi đổi ca chính thức hoàn tất, kể cả bước xác nhận cuối. Xem trước, đề nghị đang chờ, sửa ô, hoàn tác, công bố và đổi lịch dự kiến không tạo thư.
- Kiểm tra trên dữ liệu thử đã được duyệt. Đổi ca chính thức rồi mở **Lịch sử → Email đổi ca**. Mỗi lần đổi gửi một thư chung. To gồm người có ca thay đổi, Cc gồm người nhận mọi thông báo trong năm. Địa chỉ trùng ưu tiên To. Nếu To trống, nhóm Cc chuyển sang To. Mọi người thấy địa chỉ của nhau. Sửa tiêu đề, bản văn bản và HTML tại `cloud/src/services/mail-template.js`. Nút gửi thử chỉ kiểm tra kết nối bằng thư văn bản. Dùng employee_profiles.email độc lập với users.access_email. Nội dung lấy từ sự kiện gốc, không kèm lý do riêng. Không có địa chỉ thì ghi nhận bỏ qua.
- Tắt gửi sẽ tạm dừng hàng đợi và bỏ qua thay đổi mới. Bật lại sẽ tiếp tục thư đang chờ của V10. Thư đã bắt đầu gửi có thể hoàn tất. Worker gửi nền ngay sau khi lưu, giữ nhóm To/Cc tại thời điểm đổi trong `mail_outbox.remaining`. Thư cũ đang chờ vẫn gửi riêng từng địa chỉ còn lại. Nếu Gmail từ chối thư chung, thử lại cả nhóm. Cron tiếp tục mỗi phút và thử lại sau tối thiểu 1, 5, 15 phút. Hết lượt thì Admin có thể bấm Gửi lại. Gmail chấp nhận thư chưa đảm bảo thư vào hộp đến. Nếu mất phản hồi sau khi Gmail đã nhận, lần thử lại có thể tạo thư trùng. Kiểm tra mã sự kiện trong thư đã gửi trước khi gửi lại thủ công.
- Không thêm bảng, migration hoặc dependency. Dùng settings với khóa mail:gmail, operation_events và mail_outbox. Ghi hàng đợi cùng giao dịch với lịch. Lỗi Gmail sau khi lưu không hoàn tác lịch. Máy Solver không tham gia.

### Báo cáo kiểm thử local

- cloud/src/services/mail.js xử lý Gmail API, nội dung UTF-8, hàng đợi và cấu hình. cloud/src/repositories/board-edit.js và cloud/src/routes/planning.js gắn thông báo vào lần đổi ca đã lưu. cloud/src/routes/catalog.js kiểm tra quyền quản trị và xử lý API cấu hình, thử và gửi lại. cloud/src/index.js và cloud/wrangler.json chạy nền và định kỳ.
- frontend/src/components/MailSettings.vue bỏ mật khẩu, dùng Gmail do Worker quản lý. frontend/src/views/SettingsView.vue chỉ mở phần này cho Admin. Dùng lại HistoryView.vue.
- cloud/tests/isolated-site.js cung cấp môi trường thử cho cloud/tests/mail.test.js. Kiểm tra mẫu thư, quyền, D1 tạm, lọc địa chỉ, gửi đồng thời, tạm dừng, thử lại, không có người nhận. Gmail và OAuth được giả lập.
- npm.cmd test tại cloud đạt 82/82 PASS, 0 FAIL, 0 bỏ qua. npm.cmd run build tại frontend đạt, Vite cảnh báo kích thước gói ExcelJS. Chưa triển khai, chưa kiểm tra hộp thư thật hoặc Cron trên Cloudflare. Bước tiếp theo là nghiệm thu kết nối theo hướng dẫn trên.

## Cấu hình ca trực theo tháng · AutoShift V10

### Nghiệm thu năm nháp

1. Đăng nhập Admin, chọn năm ở **Cấu hình**. Giữ nguyên năm và nhân sự hiện có. Lưu **Ngày lễ & ngày lõi** cùng giới hạn đêm liên tiếp, số ngày đi ca liên tiếp và nghỉ tối thiểu giữa ca trước khi nhập giờ. Ngày lễ đã lưu được loại khỏi công chuẩn tự tính. Ngày lõi dùng cho Tết Repair.
2. Trong **Cấu hình ca trực**, chọn tháng đầu và cuối. Khi tạo năm trống, chọn 1–12 nếu áp dụng cùng mẫu. Khai báo giờ thực tế cho ca 1, 2, 3. Ngày bắt đầu và kết thúc so với ngày ghi trên lịch. Nếu ca 1 bắt đầu tối hôm trước, chọn Hôm trước và Cùng ngày. Không dùng giờ của dữ liệu demo làm giờ vận hành.
3. Nhập tối thiểu, số chính xác nếu có, phụ trách và gối ca từng ca. Mẫu hiển thị theo tháng đầu. Khi các tháng khác nhau hãy sửa từng khoảng riêng. Chỉ chọn thay định biên riêng khi muốn ghi đè cả các ngày tăng cường. Để trống công chuẩn cho tháng tự tính theo thứ Hai đến thứ Sáu trừ ngày lễ. Muốn bỏ mức nhập tay, xóa số và lưu. Công riêng từng người đã khác mức chung được giữ.
4. Nếu có mục **Lịch cuối năm trước**, nhập mã thực tế cho từng người và từng ngày được yêu cầu. Không suy diễn ô trống là nghỉ. Nhập thủ công dùng nhân sự đang hoạt động ngày 01/01 và giờ ca tháng 1. Nếu giờ hoặc nhân sự cuối năm khác, cần đối chiếu trước khi chạy. V8 Solver chỉ nhận 1, 2, 3, OFF, T, CT, DT và BKD ở lịch biên. Không tự đổi ca kép hoặc P thành mã khác. Khi tạo năm và đã có tháng 12 chính thức tương thích, hệ thống sao chép lịch cuối năm sau chỉnh sửa tại thời điểm khởi tạo. Không đồng bộ lại khi sau đó lịch cũ thay đổi.
5. Lưu, mở lại kiểm tra, khởi động Solver V10 đã cập nhật và chọn **Kế hoạch năm → Annual**. Kiểm tra kết quả trước khi áp dụng. Với năm có lịch nền, chọn tháng tương lai chưa công bố, chọn **Lưu chờ Replan**, rồi chọn ngày hiệu lực không muộn hơn tháng thay đổi đầu tiên. Để trống số người mỗi ca trong hộp thoại Replan. Chỉ khi áp dụng thành công, cấu hình mới thay thế cấu hình đang dùng. Có thể hủy phần chờ trong khoảng tháng đã chọn.
6. Kiểm tra lịch dự kiến, lịch chính thức và Excel. Mức Bắt buộc/Cảnh báo/Tắt vẫn dùng chính sách vận hành. Số người gối ca theo từng ca dùng để kiểm tra và xuất Excel. Ràng buộc R2 của Solver vẫn giữ ít nhất một người. Chấm công dùng mức tối thiểu từng ca, ưu tiên công chuẩn nhập tay nếu có, còn lại theo ngày nghỉ đã chọn trong chấm công.

### Bảo trì và phạm vi thay đổi

- Đối chiếu V8 ở autoshift/context.py, storage/repository.py, domain/shift.py, solver/inputs.py và rules/validator.py. Tệp rules/demo.py xác định rõ giờ mẫu chỉ dùng cho kiểm thử. Khi cấu hình mới chưa có hai quy tắc nền, dùng cấm 3 sang 1 và không tự tính T ngày lễ cho nhóm bán phần.
- cloud/src/services/{shifts,years,catalog}.js kiểm tra giờ, quy tắc, công chuẩn và lịch trước năm. cloud/src/repositories/{shifts,context}.js và cloud/src/routes/catalog.js xử lý API Admin GET/PUT /api/years/{year}/shifts, kế thừa và ghi đồng thời với nhật ký, kiểm tra generation. Dùng years.context_json, year_context_days.demands_json và settings với khóa shifts:{year} cho thay đổi chờ. Không thêm bảng, migration hay thư viện.
- cloud/src/repositories/{solver,plans}.js, solver/adapter.py và solver/autoshift/workflows/replan_inputs.py truyền cấu hình vào bản sao để kiểm định Replan. Giữ nguyên mô hình và thuật toán OR-Tools. Cập nhật Worker và Solver cùng phiên bản trước khi sử dụng.
- cloud/src/services/operations.js, cloud/src/repositories/{boards,attendance}.js, frontend/src/{types,excel,attendance}.ts và frontend/src/views/AttendanceView.vue đồng bộ định biên, gối ca và công chuẩn. Định biên cũ ở quy tắc vận hành chỉ dùng cho lịch chưa chuyển sang cấu hình tháng.
- frontend/src/components/ShiftSettings.vue, components/operations/OperationalPolicy.vue và views/{SettingsView,AnnualView}.vue tích hợp trong tab hiện có. cloud/tests/shifts.test.js và frontend/tests/planning.mjs kiểm tra D1 cục bộ, API và kết xuất component Vue.

### Kết quả chạy cục bộ

- Tại cloud, npm.cmd test đạt 85/85 PASS, 0 FAIL, không bỏ qua. Chạy lại riêng với `$env:TEST_SHIFT_SOLVER="1"; node --test tests/shifts.test.js` đạt 3/3, gồm hai bài đơn vị chạy lặp. Ca tích hợp dùng dữ liệu tổng hợp 13 toàn phần, 3 bán phần, 1 Khác, Annual SEED_READY, Replan VALIDATED. Thử khóa tháng đã công bố, số công nhập tay cao hơn ngày đủ điều kiện, lịch sử thiếu, ngày tăng cường và năm nhuận.
- npm.cmd run test:solver đạt 1/1 với Annual, Year Balance, Replan, Repair, Tết Repair và kiểm định snapshot. Tết Repair còn RESIDUAL_REMAINS trong tình huống thử. Không coi đây là xử lý hết tồn dư.
- Tại frontend, npm.cmd run build đạt. Vite cảnh báo gói ExcelJS trên 500 kB. Chưa nghiệm thu trực quan trên web thật. Không ghi D1 remote, không deploy. Bước tiếp theo là nghiệm thu trên môi trường được phép bằng giờ ca, định biên và lịch biên đã xác nhận.

### Dán lịch cuối năm từ Excel

Trong **Cấu hình → Cấu hình ca trực → Lịch cuối năm trước**, sao chép các ô ca liên tiếp theo ngày, không lấy tiêu đề hoặc STT. Có thể kèm cột họ tên ở đầu. Bấm phần giữa ô bắt đầu rồi nhấn **Ctrl + V**. Bấm mũi tên nếu muốn chọn thủ công.

- Có tên thì dò theo họ tên duy nhất, bỏ qua khác biệt hoa thường và khoảng trắng. Không có tên thì điền lần lượt từ dòng được chọn. Kiểm tra thứ tự trước khi dán. Ô Excel trống trong vùng dán thành OFF. Các ô ngoài vùng giữ nguyên.
- Dùng bộ mã lịch biên của V8 và V10, nhận thêm ĐT và BKĐ rồi đổi thành DT và BKD. Nếu tên trùng, không khớp, mã sai, số cột lệch hoặc vượt phạm vi thì từ chối cả vùng. Không quy đổi ca kép hay P. Kiểm tra trước khi bấm lưu, thao tác dán không tự ghi D1.
- Thay đổi ở frontend/src/components/ShiftSettings.vue và frontend/tests/planning.mjs. Chạy node --test tests/shifts.test.js tại cloud đạt 3/3, 0 lỗi, gồm mô phỏng sự kiện dán trên component Vue và kiểm tra D1 local. Frontend build đạt, còn cảnh báo kích thước gói ExcelJS. Không sửa cơ sở dữ liệu hoặc Solver. Nghiệm thu thêm thao tác Ctrl + V thật từ Excel trên trình duyệt.

### Sửa tên trong lịch cuối năm

Theo cách V8 áp dụng hồ sơ trong autoshift_web/profiles.py, cloud/src/repositories/shifts.js ưu tiên tên trong employee_profiles theo năm và ID. Tên trong bản lưu Solver chỉ dùng khi thiếu hồ sơ. Giữ nguyên ID, thứ tự và mã ca. Không cần migration hay sửa dữ liệu. cloud/tests/shifts.test.js kiểm tra sửa tên trùng trước khi dán và đổi tên sau khi lưu lịch. D1 local đạt 3/3, không lỗi. Để nghiệm thu, tải lại Cấu hình và đối chiếu với Nhân sự trước khi dán. Nếu hai hồ sơ hiện tại thực sự trùng tên thì nhập theo từng dòng, tránh ghép theo tên.

### Quyền nhân viên trên Lịch chính thức

- Đã đối chiếu V8 `operations/swaps.py`. V10 mở quyền cho tài khoản employee đang hoạt động, liên kết ID có trong danh sách tháng. Migration 0013 hiện có cố định ID xuyên năm. Không đổi CSDL.
- `cloud/src/repositories/board-edit.js` kiểm tra quyền và ngày, `cloud/src/services/review.js` kiểm tra mã và ràng buộc, `frontend/src/components/operations/CalendarBoard.vue` hiển thị thao tác theo quyền. Giữ nguyên lịch dự kiến, nhóm OTHER, quyền duyệt ngoại lệ, hoàn tác và nhập Excel.
- Nghiệm thu trên dữ liệu thử bằng tài khoản nhân viên A. Từ hôm nay, chọn B đổi ca với C. Kiểm tra lịch cập nhật ngay khi người thao tác lưu thay đổi hợp lệ. Thử sửa từng ô của người khác, ví dụ OFF thành BKĐ. Kiểm tra lịch sử ghi đúng A. Sửa ô không gửi thư đổi ca.
- V10 bỏ xác nhận từ người liên quan cho cả hai lịch. Vẫn kiểm tra ràng buộc trước khi ghi, chỉ Admin được duyệt ngoại lệ. Cấu hình cũ và đề nghị đang chờ trong D1 không còn được sử dụng, không tự áp dụng và không chặn công bố. Nếu còn cần đổi, kiểm tra lịch hiện tại rồi thực hiện lại.
- Đã gỡ API xác nhận trong routes/planning, truy vấn chờ trong boards, publication, registrations, plans và tùy chọn trong catalog, OperationalPolicy, ReviewDialog, CalendarBoard, types. Giữ bảng cũ và lịch sử. Không migration.
- D1 local dùng dữ liệu giả lập với demo=0. Các bộ board-access, catalog, employee-migration, excel, mail, work-events đạt 23/23, 0 lỗi. Kiểm thử giao diện policyUi và build frontend đạt. Chưa nghiệm thu tài khoản thật. Trước khi vận hành cần kiểm tra liên kết tài khoản với đúng nhân sự.

### Đánh dấu hôm nay trên Lịch chính thức

CalendarBoard.vue truyền ngày Việt Nam từ API hiện có cho ScheduleGrid.vue. Ngày, thứ và mã ca hiện chữ đỏ trên nền xanh nhạt cho cả ba nhóm. Ô đổi ca giữ nền vàng. Không thay đổi Excel, CSDL hoặc nghiệp vụ V8.

Kiểm thử frontend/tests/planning.mjs gồm todayColumnUi và cellActionsUi đạt 2/2, 0 lỗi. Build frontend đạt. Nghiệm thu bằng cách mở tháng hiện tại, đối chiếu Lịch dự kiến, ô đổi ca và ngày cuối tuần. Khi sang ngày, bảng cập nhật ở lần đồng bộ tiếp theo nếu vẫn trong tháng đang xem. Khi đang thao tác, đóng hộp thoại và thoát chế độ chọn ô để đồng bộ lại.

### Hiển thị người thực hiện

V10 giữ username trong nhật ký gốc. cloud/src/auth/users.js tra users.name khi trả dữ liệu. Các route bootstrap, catalog và planning áp dụng cho lịch, đăng ký, phiên bản năm, tác vụ và lịch sử. Bản ghi cũ dùng tên hiện tại. Không tìm thấy tài khoản thì hiển thị “Chưa xác định”, giữ nhãn hệ thống đã biết.

Kiểm tra bằng cách rê chuột vào ô đã đổi của cả hai lịch và đối chiếu với lịch sử. Đã cập nhật board-access.test.js và mail.test.js, chạy cùng excel và catalog đạt 19/19, không lỗi. Không thay đổi frontend, CSDL, Solver hay quyền truy cập. Chưa nghiệm thu trên web thật.

### Giờ ca và định dạng ngày

- boards.js đọc rules.shift_hours của tháng. CalendarBoard.vue và dates.ts hiển thị giờ trong popup hai lịch, ghi rõ hôm trước hoặc hôm sau, tách hai dòng khi đi ca kép. Thiếu giờ thì chỉ hiện tên ca.
- DateField.vue giữ giá trị ISO cho API và hiển thị dd/mm/yyyy ở các form. Dùng giờ Việt Nam cho mốc thời gian. Đã cập nhật lịch, nhân sự, đăng ký, thống kê, email và kiểm tra quyền xem chi tiết duyệt trong HistoryDialog. Không thay đổi D1 hoặc thuật toán.
- Kiểm thử dates, board-access, excel và mail đạt 16/16, 0 lỗi. Build frontend đạt. Nghiệm thu bằng cách mở ô ca 2 và ca kép trên hai lịch, đối chiếu cấu hình tháng, nhập 14/02/2027 trên máy dùng locale Mỹ và kiểm tra Excel. Lịch chọn ngày bật lên do trình duyệt cung cấp vẫn dùng ngôn ngữ máy.

### Sửa popup khi bấm ô lịch

ScheduleGrid.vue chỉ định dạng ngày khi hiển thị. Sự kiện cell phải truyền yyyy-mm-dd để tra lịch và đăng ký. Đây là thay đổi duy nhất trong mã vận hành. Không đổi D1, API, quyền hoặc Solver.

frontend/tests/planning.mjs và frontend/tests/dates.test.mjs kiểm tra thao tác trên component Vue với API giả lập. Thử đối chứng cùng 5 trường hợp trên ScheduleGrid của eb21d00 đều lỗi, sau sửa đều đạt.

- Đổi ca khác ngày và sửa ô trên lịch chính thức. Kiểm tra ngày, ID, revision và đường dẫn xem trước.
- Đăng ký BKĐ nhiều ngày trên lịch nền và bản tạm. Kiểm tra ngày bắt đầu và kết thúc gửi đi.
- Mở chi tiết đăng ký trên Repair. Kiểm tra ngày, nhân sự và nội dung.
- Kế hoạch năm dùng bảng để xem, không nhận sự kiện bấm ô này.

Kiểm thử local ngày 19/12/2026 trên dữ liệu tổng hợp, không ghi remote

| Bộ kiểm thử | Đạt | Lỗi |
|---|---:|---:|
| cloud npm.cmd test với TEST_SHIFT_SOLVER=1, concurrency 2 | 87 | 0 |
| cloud npm.cmd run test:solver | 1 | 0 |
| solver python -B -m unittest test_runner_access | 4 | 0 |
| frontend node --test tests/dates.test.mjs với múi giờ Việt Nam và New York, tính một lần | 9 | 0 |
| accountUi và policyUi chạy riêng | 2 | 0 |

Build frontend đạt, Vite cảnh báo gói trên 500 kB. Annual SEED_READY. Year Balance, Replan và Repair VALIDATED. Tết Repair qua kiểm định nhưng còn RESIDUAL_REMAINS ở dữ liệu thử. Khôi phục snapshot đạt.

Nghiệm thu thêm trên trình duyệt với dữ liệu thử. Bấm ca 1 tháng 01/2027, xem giờ và thử đổi khác ngày, mở Sửa ô rồi hủy. Đăng ký nhiều ngày trên lịch dự kiến và kiểm tra lại trong Repair. Chưa push hoặc deploy.

## Tổng hợp công theo kỳ – nghiệm thu local

Đã đối chiếu báo cáo V8 (autoshift_web/reports.py) và cách ghép lịch vận hành V10. Trong Thống kê → Tổng hợp công, ba chế độ dùng chung bảng, bộ lọc và một lần tải API. Mốc ngày theo giờ Việt Nam khi tải báo cáo.

- Thực tế tính đến hết hôm qua theo lịch chính thức đã sửa. Đây là dữ liệu lịch, chưa xác nhận có mặt. Nếu thiếu lịch chính thức, bỏ qua phần ngày đã qua của tháng đó, liệt kê tháng thiếu và ẩn chuẩn cùng chênh lệch của Thực tế và Tổng năm.
- Tương lai tính từ hôm nay, ưu tiên chính thức, dự kiến đã tạo, rồi kế hoạch năm. Đăng ký chưa đưa vào lịch chưa tính. Năm chưa bắt đầu mặc định mở Tương lai.
- Tổng năm cộng hai phần trước khi làm tròn. Ca kép tính cả hai ca. Q bằng công cơ bản cộng tổng phút OT hợp lệ chia 480. OT ngoài giờ chỉ lấy bản đã xác nhận theo ngày.
- Chuẩn tháng hiện tại chia theo số ngày thứ Hai đến thứ Sáu đã qua, trừ lễ cấu hình, tối đa bằng chuẩn tháng. Phần còn lại sang tương lai. Các tháng khác giữ chuẩn đã thiết lập. Chênh lệch bằng Q trừ chuẩn. Khi qua nửa đêm bấm Làm mới để cập nhật mốc.

Các tệp sửa theo nhóm
- cloud/src/repositories/year-data.js, routes/catalog.js, services/statistics.js và services/reports.js chọn nguồn, tính kỳ, lọc và sắp xếp. Không migration, không ghi lịch, không sửa thuật toán Solver.
- frontend/src/views/ReportsView.vue, components/StatisticsTable.vue, dates.ts, types.ts và excel.ts hiển thị kỳ, nguồn, chênh lệch và xuất Excel.
- cloud/tests/catalog.test.js, v8-db.test.js, excel.test.js và frontend/tests/dates.test.mjs, planning.mjs kiểm tra ca kép, chuẩn chỉnh tay, ngày lễ, OT, nguồn lịch, bộ lọc, Excel và nút chuyển kỳ. README.md ghi hướng dẫn.

Kiểm thử giả lập local gồm npm.cmd test tại cloud (88 PASS, 0 FAIL) và node --test frontend/tests/dates.test.mjs (10 PASS, 0 FAIL). Build frontend đạt, Vite cảnh báo gói trên 500 kB. Test component Vue chưa thay thế nghiệm thu trực quan trên trình duyệt.

Nghiệm thu bằng cách chọn một người có đủ lịch chính thức, so ngày cuối Thực tế và ngày đầu Tương lai, cộng công và phút OT đối chiếu Tổng năm. Q hiển thị có thể lệch 0,001 do làm tròn. Thử năm thiếu lịch và xuất Excel kiểm tra ba trang công cùng hai trang CT, ĐT. Chờ nghiệm thu trước khi đưa lên Cloudflare.

## Solver local khi mất mạng

Đã đối chiếu giới hạn thời gian Repair V8 và V10. solver/runner.py chỉ thay cách liên lạc với Worker. Giữ nguyên thuật toán, thời gian giải, quyền Access, API và D1. Không cần deploy hoặc build giao diện.

- Sau khi tác vụ hiện tại kết thúc, mở lại Chay_Solver.bat để dùng mã mới. Khi chờ việc, kiểm tra trạng thái và gửi kết quả, lỗi mạng tạm thời được thử lại sau 5, 10, 30 rồi 60 giây mỗi lần. Thời gian này tính từ lúc phát hiện lỗi. Mỗi yêu cầu HTTP có timeout 90 giây. Chế độ --check và --once vẫn báo lỗi ngay khi gặp lỗi mạng.
- Khi đã nhận dữ liệu, tiến trình con tiếp tục giải theo ngân sách cũ. Giữ cửa sổ mở. Kết quả chưa gửi nằm trong bộ nhớ. Solver kiểm tra trạng thái trước mỗi lần gửi, bỏ kết quả nếu tác vụ đã đóng. Lệnh hủy chỉ có hiệu lực tại máy Solver khi liên lạc được. Nếu mất phản hồi sau khi gửi, xem kết quả trên web.
- Không có lưu tiến độ xuống đĩa. Nếu mất phản hồi ngay lúc nhận việc, Worker có thể đang báo running nhưng máy chưa nhận được dữ liệu. Nếu đã xác nhận không máy nào đang xử lý và tác vụ vẫn bị kẹt, hủy trên web rồi tạo lại. Tương tự khi tắt máy, đóng BAT hoặc xác thực lại thất bại. Lỗi phân quyền 403 không tự thử lại.
- Kiểm thử local với dữ liệu giả lập gồm solver/test_runner_access.py (10/10, có mô phỏng lỗi mạng, hủy, mất phản hồi và gia hạn), frontend/tests/dates.test.mjs (10/10), npm.cmd run test:solver (1/1). Đã sửa frontend/tests/planning.mjs để mô phỏng submit của form hiện tại. Annual SEED_READY, Year Balance, Replan và Repair VALIDATED, Repair Tết qua kiểm định nhưng còn RESIDUAL_REMAINS. Khôi phục JSON đạt.
- Nghiệm thu trên môi trường thử bằng cách ngắt mạng sau khi Solver nhận Repair, nối lại và xem kết quả trên web. Thử thêm trường hợp hủy từ máy khác trong lúc ngắt mạng. Chưa thử ngắt mạng thật.

## Ghi chú bàn giao CSDL D1 (Bảng V8 cũ không còn dùng trong V10)

Ba bảng `swap_requests`, `priority_inputs` và `operation_requests` trong `0008_v8_business_data.sql` là bảng di sản từ bản V8 (giữ lại trong schema để tương thích công cụ import dữ liệu lịch sử V8 sang D1, không xóa trên CSDL đang vận hành). Mã nguồn vận hành V10 không còn đọc hoặc ghi vào ba bảng này.

## Chống kẹt hàng đợi Solver – bản local

V8 đánh dấu gián đoạn khi API khởi động lại. V10 dùng tín hiệu từ Solver vì Worker có thể khởi động lại trong lúc máy local vẫn tính. Quy tắc sau thay thế hướng dẫn chờ kết nối vô thời hạn ở trên khi đã triển khai Worker mới.

- cloud/migrations/0015_solver_heartbeat.sql thêm jobs.heartbeat_at (giây UTC) vì created_at là lúc xếp hàng, không cho biết Solver còn hoạt động. Thêm jobs_status(status,id) và registrations_month(month). cloud/tools/import-v8.js bỏ qua cột mới khi đọc V8.
- cloud/src/repositories/solver.js và cloud/src/routes/planning.js ghi mốc khi nhận việc và cập nhật tối đa một lần mỗi 30 giây. solver/runner.py dùng probe chỉ đọc khi khởi động hoặc --check. cloud/src/index.js tận dụng cron mỗi phút, độc lập với gửi Gmail.
- Sau 15 phút tính từ mốc lưu cuối, lần quét tiếp theo chuyển running sang interrupted, ghi sự kiện và giải phóng hàng đợi. Không hủy queued. Thời gian tính có thể dài hơn 15 phút nếu vẫn gửi tín hiệu. Khi mất mạng lâu, kết quả cục bộ của việc đã bị ngắt sẽ bị từ chối. Cần chạy lại thủ công. Không thay đổi lịch hoặc thuật toán.
- frontend/src/components/JobMonitor.vue ưu tiên việc đang chạy rồi đến việc chờ lâu nhất. Kiểm thử tại cloud/tests/attendance.test.js, frontend/tests/planning.mjs và dates.test.mjs.
- Kết quả local 89/89 backend, 12/12 Vue, 10/10 Python, 1/1 tích hợp Worker và OR-Tools. Annual SEED_READY, Year Balance, Replan và Repair VALIDATED, Repair Tết RESIDUAL_REMAINS. JSON khôi phục đạt. Build đạt, còn cảnh báo gói lớn hơn 500 kB.
- Nghiệm thu local bằng bài test Solver heartbeat trong attendance.test.js. Bài test chỉnh mốc giả lập, gọi trực tiếp scheduled, kiểm tra probe, trạng thái sau 10 và 15 phút, nhật ký, kết quả muộn, nhận việc kế tiếp và kế hoạch truy vấn hai index. Chưa thử cron thật trên Cloudflare.
- Khi được phép triển khai, chờ hàng đợi trống, áp dụng migration trước Worker, kiểm tra cron mỗi phút và mở lại Solver mới. Không cần migration nếu chỉ xem mã nguồn.

## Mốc lịch — nghiệm thu phần 1 trên local

Đã đối chiếu autoshift_web/operations/planning.py và deltas.py của V8 với luồng đăng ký, Repair, công bố và thu hồi V10. Dữ liệu đăng ký trực tiếp thay đổi khi người dùng sửa hoặc hủy, nên không thể dùng danh sách mới nhất để giải thích một kết quả cũ.

- cloud/migrations/0016_schedule_stages.sql thêm schedule_stages, operation_months.active_stage_id và operation_events.stage_id. Mỗi mốc tham chiếu month_versions. Mỗi tháng có tối đa một bản cuối chưa thu hồi. Migration chỉ ánh xạ kết quả Repair thành công và bản chính thức đang có, đánh dấu legacy. Không dựng lại lịch lãnh đạo hoặc danh sách đăng ký chưa lưu. cloud/tools/import-v8.js loại các cột mới khỏi truy vấn nguồn V8.
- cloud/src/repositories/solver.js lưu tạm đầu vào trong jobs.request_json ở Worker khi nhận Repair hoặc Repair Tết. Không gửi phần ghi chú và hồ sơ bổ sung này sang Python. Khi kiểm định đạt và dữ liệu còn hợp lệ, cùng giao dịch lưu kết quả sẽ chốt REGISTRATION và REPAIR. Không đổi thuật toán. month-view.js chọn đăng ký và hồ sơ theo lần chạy. frontend/src/types.ts và frontend/src/components/operations/RepairRegistrations.vue phân biệt bản đã lưu với đăng ký hiện tại.
- Trong cloud/src/repositories, plans.js cập nhật mốc khi công bố tạm và thu hồi. board-edit.js gắn sự kiện với mốc đang dùng. publication.js lưu bản cuối theo quy trình một lần hiện tại (PUBLISH_2 có cờ single_step), ghi chú, nước ngoài, nhóm Khác, vi phạm và phần thay đổi lúc thu hồi. Không tạo PUBLISH_1 giả.
- cloud/tests/v8-db.test.js thử nâng cấp dữ liệu cũ. cloud/tests/solver-pipeline.js thử hai lần Repair cùng tháng, đăng ký thay đổi, tác vụ lỗi, công bố, sửa nhóm Khác và thu hồi. Backend npm.cmd test 90 PASS, 0 FAIL. npm.cmd run test:solver 1 PASS, 0 FAIL. Frontend node --test tests/dates.test.mjs 12 PASS, 0 FAIL. Build đạt, Vite cảnh báo gói vượt 500 kB. Repair Tết còn RESIDUAL_REMAINS trên dữ liệu thử.
- Nghiệm thu trên D1 thử đã áp dụng 0016. Chạy Repair khi một người đăng ký BKĐ, đổi đăng ký sang ĐT rồi chạy lại. Trong Kế hoạch tháng mở từng kết quả theo mã lần chạy. Bản trước vẫn phải ghi BKĐ, bản sau ghi ĐT. Thử công bố, sửa ô rồi thu hồi và kiểm tra lịch sử. Không chạy migration khi có tác vụ đang xử lý.
- Giới hạn của phần 1: chưa mở giao diện hai lần công bố hoặc quyền đổi ca mới. File JSON lịch năm vẫn chỉ khôi phục lịch nền và ngữ cảnh, chưa phải bản sao lưu các mốc nghiệp vụ. Không dùng file này thay bản sao lưu D1. Chưa triển khai remote. Sau nghiệm thu sẽ tiếp tục Kế hoạch tháng và Lịch đăng ký.

## Mốc lịch — giai đoạn 2 đến 4 trên V10 local

Phần này thay thế mô tả công bố một bước ở giai đoạn 1. Giữ nguyên Solver V8 và cách tính công. Đã đối chiếu luồng đăng ký, ghi thay đổi theo ô và thu hồi với planning.py và deltas.py của V8.

### Cách sử dụng và nghiệm thu

1. Trong Lịch đăng ký, mở một tháng thử, đăng ký BKĐ và một ngày CT nước ngoài. Chạy Repair tại Kế hoạch tháng. Ba mục cho phép xem lịch năm gốc, đăng ký tại thời điểm chạy và kết quả tối ưu theo từng mã tác vụ. Đổi CT thành ĐT rồi so sánh với Đăng ký hiện tại. Tệp Excel đăng ký hiển thị mã đã đăng ký và trang chi tiết, tổng công vẫn theo lịch nguồn.
2. Chọn lịch tối ưu hợp lệ. Mở Lịch công bố → Lịch công bố lần 1, sửa ô hoặc nhập Excel bằng tài khoản quản lý. Đối chiếu với Lịch tối ưu. Bản tối ưu giữ nguyên. Nhân viên chưa đọc được bản lãnh đạo đang sửa.
3. Công bố lần 1 để khóa bản lãnh đạo và mở Lịch công bố lần 2. Nhân viên có liên kết nhân sự trong lịch được đổi ca kể cả giữa hai người khác từ hôm nay, theo quy tắc vận hành. Không sửa ô tùy ý ở bước này. Kiểm tra lịch lần 1 chưa đổi và không gửi thư cho lần đổi tự do.
4. Công bố lần 2 tự chuyển sang Lịch chính thức. Lần 2 đánh dấu khác biệt với lần 1. Lịch chính thức xem cùng phiên bản, không tô thay đổi. Thử sửa ô và đổi ca ở Lịch thực tế, kiểm tra bản chốt vẫn nguyên. Chấm công, CT–ĐT, thông báo đổi ca và phần thực tế của thống kê đọc kênh official. Dự báo dùng lịch thực tế nếu đã chốt, kế đến lịch đang đổi sau lần 1, Repair đã chọn, rồi lịch năm. Giữ cách đọc dự kiến cũ cho dữ liệu chưa có mốc.
5. Thu hồi lần 2 ở Lịch chính thức để trở lại bước đổi tự do. Thu hồi lần 1 ở mục lần 2 để trở về bản lãnh đạo. Thử cả giữ thay đổi và khôi phục lúc công bố. Quản lý có thể chọn bản đã thu hồi theo thời gian ở từng mục, kể cả Lịch thực tế. Các bản này chỉ để xem và xuất Excel.

### Dữ liệu và mã nguồn

- Migration cloud/migrations/0016_schedule_stages.sql dùng chung cho cả bốn giai đoạn. Một bảng schedule_stages liên kết REGISTRATION → REPAIR → PUBLISH_1 → PUBLISH_2. month_versions lưu nội dung theo tháng và hàm băm. operation_months.active_stage_id trỏ tới mốc hiện hành. operation_events.stage_id và channel phân biệt chỉnh sửa bản lãnh đạo, đổi tự do và trực thực tế. Lịch thực tế dùng phần thay đổi trên bản chốt. Không nhân đôi nội dung lần 2 cho tab chính thức.
- Trong cloud/src/repositories, solver.js và month-view.js giữ đầu vào theo lần chạy. plans.js, registrations.js, board-edit.js, publication.js và boards.js xử lý chọn bản, khóa, quyền đổi ca, lịch sử và thu hồi. year-data.js chọn nguồn dự báo. routes/catalog.js và routes/planning.js kiểm soát đọc, ghi. services/mail-template.js đổi tên lịch trong thư. cloud/tools/import-v8.js ánh xạ bản chính thức khi nhập V8 vào D1 mới.
- Trong frontend/src, App.vue, state.ts, types.ts và views/ProposedScheduleView.vue tách điều hướng. views/MonthlyView.vue và components/operations/{CalendarBoard,RepairRegistrations,WindowsDialog}.vue dùng lại bảng lịch và hộp thoại. excel.ts xuất theo mục đang xem. dates.ts, views/{ReportsView,AttendanceView}.vue, components/{EventManager,MailSettings,WorkTracking}.vue và components/operations/OperationalPolicy.vue đồng bộ tên lịch.
- Kiểm thử tại cloud/tests/{isolated-site,board-access.test,excel.test,mail.test,work-events.test,solver-pipeline,v8-db.test}.js và frontend/tests/{planning,dates.test}.mjs.

### Sao lưu và giới hạn

JSON kiểm định năm vẫn chỉ dùng cho kế hoạch và ngữ cảnh. Muốn chuyển cả lịch sử cần sao lưu CSDL. Đã kiểm tra riêng với dữ liệu giả lập, xuất D1 local bằng Wrangler thành hai tệp SQL với --no-data và --no-schema. Nạp cấu trúc trước rồi dữ liệu vào D1 local trống. PRAGMA foreign_key_check trả 0 lỗi, đủ 4 mốc và tệp nhị phân mẫu của sự kiện. Thử nhập tệp gộp vào SQLite gặp lỗi tham chiếu bảng chưa tạo. Chưa kiểm tra phục hồi toàn bộ dữ liệu thật. Không dùng tệp thử để thay dữ liệu vận hành.

Mốc cũ thiếu đầu vào hoặc chưa từng có lần 1 không thể khôi phục chính xác từ lịch cuối. Cảnh báo và chỉ tiêu trên lịch cũ được tính lại theo cấu hình đang có. Chưa nghiệm thu trực quan trên trình duyệt và Excel desktop. Trước khi triển khai cần sao lưu, đợi hàng đợi trống, áp dụng 0016 trước Worker và kiểm tra lại một tháng cũ. Chưa thao tác remote.

### Kết quả cuối trên local

- Backend npm.cmd test -- --test-concurrency=3 đạt 90/90, 0 FAIL. Đã sửa hồi quy chọn nhầm nguồn ở API V8 cũ và chạy lại nguyên bộ.
- npm.cmd run test:solver đạt 1/1, 0 FAIL. Annual SEED_READY, Year Balance, Replan và hai lần Repair VALIDATED, Repair Tết RESIDUAL_REMAINS. JSON kế hoạch xuất và nhập lại đạt.
- Frontend node --test tests/dates.test.mjs đạt 13/13, 0 FAIL, bao gồm kiểm tra chuyển ba mục kế hoạch và xuất đúng nguồn. npm.cmd run test:accounts đạt. npm.cmd run build đạt, cảnh báo ExcelJS 936,76 kB sau minify. git diff --check đạt.

## Mã LĐ · Trực lãnh đạo

- Đã đối chiếu V8 tại autoshift_web/operations/codes.py, schedules.py và planning.py. V10 lưu LD, hiển thị LĐ. Cho nhập khi sửa ô theo quyền hiện có và khi nhập Excel. Không thêm lựa chọn đăng ký, đổi ca tự do hay tự động xếp LĐ.
- Mỗi ô LĐ tính 1 công cơ bản cho toàn phần, bán phần và Khác. Bảng thống kê không có cột LĐ riêng. LĐ không cộng vào Đi T, ca 1–2–3, định biên, OT ca hoặc giờ trực lễ. Chấm công thời gian quy đổi như T theo quy tắc ngày thường và cân đối hiện có.
- Backend cloud/src/services/{review,operations,statistics,mail-template,shifts}.js xử lý mã, công, nhãn và lịch cuối năm. repositories/{context,solver}.js giữ LD khi kế thừa năm và chỉ quy đổi thành T trong phần lịch trước năm gửi Solver. Không đổi Python, OR-Tools hoặc CSDL.
- Frontend frontend/src/{state.ts,types.ts,excel.ts}, components/{ScheduleGrid,ShiftLegend,ShiftSettings,StatisticsTable}.vue và views/{AttendanceView,AnnualView,ReportsView}.vue đồng bộ hiển thị, nhập và xuất.
- Đã cập nhật cloud/tests/{catalog,attendance,excel,shifts}.test.js và frontend/tests/planning.mjs. D1 giả lập và backend 91/91, Vue 13/13, tích hợp Solver 1/1, tổng 105 PASS, 0 FAIL. Chạy lại hai bài chấm công và lịch cuối năm sau khi sửa chú thích đều đạt. Build đạt, còn cảnh báo dung lượng ExcelJS. Repair Tết còn RESIDUAL_REMAINS trên bộ thử.
- Nghiệm thu local bằng cách thay một ô T thành LĐ, kiểm tra công không đổi và số Đi T giảm 1. Xuất Excel, nhập lại cả LĐ và LD, công bố hai lần và đối chiếu Lịch thực tế. Thử ngày lễ, kiểm tra không cộng giờ lễ. Chưa nghiệm thu thủ công trên web và Excel desktop. Chưa triển khai remote.

### Ảnh đại diện trong Nhân sự

- V8 quản lý hồ sơ theo năm. V10 dùng ID cố định nên migration `0017_employee_photo.sql` thêm một cột `employees.photo` kiểu BLOB, mặc định NULL. Áp dụng migration trước khi chạy Worker mới. Thay hoặc xóa ảnh có hiệu lực ở mọi năm.
- Admin vào Nhân sự, chọn thêm hoặc sửa hồ sơ, chọn JPG, PNG hoặc WebP tối đa 10 MB, kéo để căn và điều chỉnh mức phóng to rồi lưu. Bấm ảnh cạnh tên để xem lớn. Hủy để bỏ thay đổi. Người chưa có ảnh hiển thị chữ cái đầu.
- `PhotoEditor.vue` tạo WebP 256 × 256. `PersonnelView.vue` và `types.ts` dùng cờ `has_photo` để chỉ tải ảnh khi cần. Trong `cloud/src`, `routes/personnel.js` kiểm tra quyền, `services/personnel.js` kiểm tra cấu trúc và giới hạn 100 KB, `repositories/personnel.js` và `personnel-edit.js` lưu cùng giao dịch hồ sơ. Nhật ký ảnh chỉ ghi thao tác và ID. Đổi riêng ảnh không kích hoạt Replan.
- Đã rà truy vấn bảng employees và cập nhật `employee-migration.test.js`, `personnel-edit-db.test.js`. D1 local giả lập đạt 92/92 bài backend, 13/13 bài ngày tháng và kiểm thử giao diện tài khoản đạt, không có lỗi. Build đạt với cảnh báo dung lượng ExcelJS. Chrome local đã kiểm tra chọn, phóng to, lưu, xem lớn, thay, hủy xóa và xóa ảnh.
- Khi nghiệm thu, thử mở cùng ID ở hai năm, kiểm tra ảnh dùng chung và xác nhận các tab lịch không tải ảnh. Chưa triển khai remote.

### Gỡ xuất Excel trong Thống kê

- V8 tách phần lập báo cáo và tạo tệp. Trên V10, giữ cách tính và API báo cáo, bỏ nút trong `ReportsView.vue`, nhánh tải báo cáo trong `api.ts` và hàm tạo 5 sheet trong `excel.ts`. Không đổi D1 hay Solver.
- Bỏ bài kiểm tra tệp thống kê cũ trong `cloud/tests/excel.test.js`. Bổ sung kiểm tra nút, dữ liệu Chi tiết và Làm mới trong `frontend/tests/planning.mjs`.
- Local đạt 91/91 bài ở cloud và 13/13 bài frontend, 0 lỗi. Build đạt với cảnh báo dung lượng ExcelJS. Chrome demo xác nhận ba mục Thống kê không tải gói Excel và không có nút xuất. Nhân sự và Chấm công vẫn có nút xuất.
- Khi nghiệm thu, chuyển ba kỳ ở Tổng hợp công, đổi bộ lọc Chi tiết, bấm Làm mới rồi thử xuất một lịch tháng. Chưa triển khai remote.

### Dự phòng Lịch thực tế trên Google Sheets

D1 là nguồn chính. Worker chỉ ghi bản xem một chiều của Lịch thực tế sau công bố lần 2. V8 xuất lịch tháng theo yêu cầu. V10 dùng lại `readBoard(db, month, "official")` để lấy lịch sau sửa, kể cả nhóm Khác. Không chuyển ảnh, email, nội dung CT/ĐT, lịch sử hay người thực hiện.

#### Bật đồng bộ

1. Bật Google Sheets API. Tạo Service Account riêng, không cần cấp vai trò quản trị dự án. Tạo một bảng tính trống **dùng chung cho tất cả các năm** ở tài khoản Google được phép lưu lịch. Chia sẻ đúng file cho email Service Account với quyền Editor. Chỉ cấp Viewer cho anh em, không chia sẻ công khai.
2. Trong Cloudflare Worker, thêm hai biến dạng Secret cho môi trường cần dùng. Không ghi vào Git, log hay chat. `SHEETS_SERVICE_ACCOUNT` nhận toàn bộ JSON khóa của Service Account, giữ nguyên các ký tự xuống dòng đã mã hóa trong private_key. `SHEETS_FILE_ID` chỉ nhận ID nằm giữa `/d/` và `/edit` trong URL, không kèm dấu ngoặc hoặc năm. Biến cũ `SHEETS_FILES` không còn được đọc. Chỉ cấp quyền xem cho người được phép xem lịch của tất cả các năm. Không sử dụng khóa Gmail.
3. Thiếu một trong hai Secret thì Worker không gửi dữ liệu. Khi bật, cả các tháng đã công bố trước đó cũng được đồng bộ. Mỗi phút xử lý tối đa một tháng, ưu tiên thu hồi rồi tháng hiện tại. Nếu nhiều tháng chờ hoặc Google gặp lỗi, độ trễ có thể hơn một phút. Mở lại Cấu hình theo năm để xem lần ghi thành công, lỗi và số tháng chờ.
4. Ghim link **trực tiếp từ Google** cho cả nhóm trước khi web gặp sự cố. Kiểm tra mốc giờ Việt Nam ở đầu từng trang trước khi dùng. Khi mất kết nối, file chỉ phản ánh lần cập nhật thành công gần nhất. Nếu vừa thu hồi mà đồng bộ lỗi, cần báo ngay cho nhóm qua kênh khác.

Worker tạo tab theo tháng và năm (12-2027, 01-2028…) khi có lịch thực tế, đặt múi giờ Việt Nam và tính lại mỗi phút cho quy tắc hôm nay. Tab mặc định của Google được giữ lại. Mẫu grid2 tự cập nhật các tháng đã công bố khi đồng bộ. Cố định ba hàng đầu và hai cột trái, tách ngày và thứ, giữ thứ tự nhân sự và bỏ dòng phân nhóm. Không nhập riêng, đổi tên hoặc xóa tab do Worker quản lý. Mỗi lần cập nhật sẽ ghi lại nội dung và định dạng vùng lịch tháng, xóa dòng thừa. Thu hồi thay lịch bằng thông báo. Nếu file bị sửa hoặc xóa thủ công, có thể trỏ toàn bộ lịch sang một file trống mới để tạo lại, rồi thu hồi quyền chia sẻ file cũ. Thay cấu hình không tự xóa file cũ.

#### Bảo trì và kiểm thử

- `cloud/src/index.js` dùng cron hiện có. `services/sheets.js` kiểm tra revision, generation, phiên bản hồ sơ và thay đổi nhân sự đã áp dụng, xác thực Google, giữ lượt ghi và xử lý thử lại. `web_meta` lưu trạng thái theo file và tháng, không thêm migration. Đổi hồ sơ có thể làm đồng bộ lại nhiều tháng của năm liên quan. Mỗi tab lấy đúng danh sách và nhóm từ Lịch thực tế tháng đó. Thay đổi còn chờ Replan chưa thay thế ca trên lịch. Nhóm Khác theo trạng thái đầu tháng như trên web. Sửa tên dùng chung có thể cập nhật cả các năm cũ. Không gọi Google khi phiên bản đã khớp.
- `services/sheets-grid.js` tạo lệnh ghi theo lô, ghi tên và mã ca dưới dạng văn bản cùng quy tắc kiểm tra bên dưới. `routes/catalog.js`, `frontend/src/types.ts` và `views/SettingsView.vue` hiển thị trạng thái cho admin. Không thay đổi cách ghi lịch, Gmail hoặc Solver.
- `cloud/tests/sheets.test.js` dùng D1 local và Google giả lập. Bộ cloud đạt 93/93, frontend 13/13, 0 lỗi. Build đạt với cảnh báo dung lượng ExcelJS. Wrangler dry-run đạt. Chrome local hiển thị đúng link và trạng thái khi chưa có lịch.
- Nghiệm thu trên file thử bằng dữ liệu giả trước khi dùng thật. Đối chiếu cùng tháng ở hai năm, thêm người nhóm Khác rồi ngừng từ tháng sau. Kiểm tra ca kép, ngày lễ, đổi ca, thu hồi và công bố lại. Thử rút quyền ghi rồi cấp lại để kiểm tra đồng bộ bù. Đo CPU cron trên Cloudflare khi có cả lịch và email. Chưa xác minh Google thật, giới hạn CPU hoặc giao diện bảng tính trên điện thoại.

#### Kiểm tra trực tiếp trên Google Sheets

- Đối chiếu công thức Excel trong `frontend/src/excel.ts` và quy tắc vận hành trong `operations.js`. Sáu dòng cuối gồm ĐĐV phụ trách, gối ca, tổng người từng ca 1–3 và ca 3 sang ca 1. C1/C2/C3 báo ca thiếu, VP báo vi phạm nghỉ. Ô số người đỏ khi lệch định biên. Ca kép tính cả hai ca. Nhóm Khác chỉ hiển thị.
- `sheets-checks.js` tạo công thức và dữ liệu ẩn trong `_QUY_TAC` gồm ID, quyền phụ trách, ca cuối tháng trước và định biên. Ẩn tab không phải cơ chế phân quyền. Chỉ chia sẻ file với người được phép xem các dữ liệu này. `sheets-grid.js` đưa công thức vào cùng lượt ghi. `sheets.js` theo dõi phiên bản quy tắc để tạo lại khi cần. Không thêm bảng D1.
- Khi web lỗi, quản lý nhân bản tab tháng trong cùng file, giữ tên riêng cho bản sao và chỉ sửa mã ca. Không chèn, xóa, đảo dòng hay sửa công thức. Bản sao vẫn dùng quy tắc chung và tham chiếu tab tháng trước gốc. Khi web phục hồi, đối chiếu và cập nhật các thay đổi trên AutoShift. Không đồng bộ ngược. Đây là cảnh báo, không chặn chỉnh sửa.
- `cloud/tests/sheets.test.js` kiểm tra công thức sinh ra, nhóm Khác, ca kép, đổi năm theo ID, tắt quy tắc và thu hồi. Bộ cloud local đạt 94/94, 0 lỗi. Wrangler dry-run đạt. Chưa kiểm tra bộ máy tính công thức thực của Google. Khi nghiệm thu, thử đổi ca kép, thiếu phụ trách, ca 3 sang 1 và thiếu lịch tháng trước trên bản sao. Kiểm tra cả ngày đầu tháng sau khi sửa ngày cuối tháng.

## Đăng ký T trong Repair tháng

V8 đã có mã T cho hành chính. V10 cho phép người đi ca đăng ký T theo ngày hoặc khoảng ngày trong tháng, trên ca trực hoặc OFF. Mỗi T tính một công, không tham gia định biên 1–2–3. Repair giữ T đã đăng ký, tìm người đủ điều kiện thay ca và cân đối theo mục tiêu hiện có. Không đảm bảo người đăng ký được xếp bù đúng một ca khác. Không tự sinh T cho nhóm toàn phần hoặc đặt chỉ tiêu T theo tháng.

### Phạm vi thay đổi

- `cloud/migrations/0019_registration_t.sql` mở rộng CHECK của registrations bằng cách sao chép bảng và khôi phục chỉ mục tháng. Không thêm bảng lâu dài.
- `cloud/src/repositories/registrations.js` kiểm tra mã, thời điểm và ngày lễ. Trong `cloud/src/services`, `planning.js` kiểm tra T của nhóm toàn phần có yêu cầu cố định hợp lệ, `statistics.js` nhận T khi tính công.
- Trong `solver/autoshift`, `workflows/repair_inputs.py` nhận yêu cầu T, `solver/constraints.py` cho phép T cố định, `rules/validator.py` kiểm tra độc lập và `metrics/credit.py` tính công. Giữ cách xếp T thông thường của nhóm bán phần.
- Trong `frontend/src/components/operations`, `RegistrationDialog.vue` thêm T · Hành chính, `RepairRegistrations.vue` đếm ngày T.
- Trong `cloud/tests`, `catalog.test.js`, `employee-migration.test.js`, `v8-db.test.js` và `solver-pipeline.js` kiểm tra điều kiện, dữ liệu cũ, quyền và vòng đời lịch. Trong `frontend/tests`, `dates.test.mjs` và `planning.mjs` kiểm tra thao tác đăng ký.

### Kết quả local và nghiệm thu

Dữ liệu giả lập, 115/115 PASS, 0 FAIL. Backend 99, giao diện 15, tích hợp Worker + D1 local + OR-Tools 1. Annual, cân bằng năm, Replan, Repair và Repair Tết chạy được. Bài Tết còn mục tiêu mềm chưa đạt (RESIDUAL_REMAINS). Build frontend đạt, có cảnh báo gói ExcelJS trên 500 kB.

1. Mở đăng ký tháng demo, chọn ngày trực tương lai và chọn T. Thử thêm một khoảng ngày OFF. Không có trường nội dung hoặc nước ngoài.
2. Chạy Repair, kiểm tra T đúng ngày, đủ định biên và tổng công. Công bố trên demo rồi đối chiếu T. Thử ngày bị khóa, ngày đã bắt đầu và ngày lễ cấm T.
3. Thu hồi, hoàn tác theo quy trình, xóa đăng ký T và chạy lại Repair. Kiểm tra lịch sử lần chạy trước vẫn giữ T.

Chỉ thử migration local. Khi triển khai cần áp dụng 0019, cập nhật Worker và frontend, khởi động lại Solver với mã mới trước khi nhận tác vụ.

## Cân công lễ khi lập lịch

V8 phạt cả khi nhóm bán phần trực ít hơn mục tiêu. V10 dùng mức đó làm ngưỡng trên mềm. Solver ưu tiên hạn chế thiếu ca của nhóm toàn phần và hạn chế vượt ngưỡng hỗ trợ. Tiếp đó Solver phân bổ đều trong nhóm bán phần, cuối cùng cân lũy kế của nhóm toàn phần. Các ràng buộc định biên, phụ trách, nghỉ, gối ca và công chuẩn bán phần vẫn giữ nguyên.

- `solver/autoshift/metrics/holiday.py` gom tên đợt lễ không phân biệt hoa thường và khoảng trắng hai đầu. Mỗi lượt thiếu so với mức chia lấy phần nguyên hoặc vượt mức đó hơn một lượt được tính theo bình phương độ lệch ngoài khoảng. Ví dụ thiếu 3 lượt bị phạt 9, ba người mỗi người thiếu 1 lượt bị phạt tổng cộng 3.
- Điểm lũy kế dùng số ngày đủ điều kiện theo từng đợt. Annual tính tới tháng đang xếp, Replan và cân bằng năm xét lịch năm. Repair thường mặc định giữ lịch lễ. Khi bật cân lễ, Repair xét đợt liên quan và lịch tham chiếu. Repair Tết chấm riêng các ngày lõi theo ưu tiên toàn phần. Điểm mới có trọng số, không so trực tiếp với điểm phiên bản cũ.
- `solver/autoshift/solver/holiday.py` biểu diễn điểm bằng CP-SAT. `solver/autoshift/solver/objective_registry.py` và `cloud/src/services/config-v8.json` cập nhật mô tả mục tiêu. Không thay đổi mã mục tiêu hay thứ tự người dùng đã đặt.
- `solver/test_holiday.py` kiểm tra nhóm phụ trách, thiếu người, chia thiếu lượt, lịch cũ, thay đổi nhân sự và tên đợt. Từ thư mục solver chạy `python -B -m unittest test_holiday test_runner_access`.

Nghiệm thu trên bản demo sau khi khởi động lại Solver. Chạy Annual với Cân công lễ đứng đầu. Đối chiếu từng đợt, tổng năm và kiểm tra các ca bắt buộc. Bài thử tháng 2/2027 với 15 toàn phần (6 phụ trách), 6 bán phần hỗ trợ, công chuẩn 15 và 7 ngày lễ có 3 ca × 3 người/ngày tìm được lịch hợp lệ với 21, 27 và 15 lượt tương ứng. Đây là kết quả khả thi của dữ liệu thử. Công chuẩn hoặc khóa lịch khác có thể làm thay đổi phân bổ. Lịch đã lưu không tự thay đổi.

Kiểm thử local 120 PASS, 0 FAIL gồm 99 backend, 20 Python (5 bài hồi quy V8 chạy với module V10) và 1 tích hợp Worker, D1 local, OR-Tools qua 5 luồng. Repair Tết còn mục tiêu mềm chưa đạt. Không sửa frontend, không migration.

## Màu T và BKĐ trên lịch V10

Giữ mã T hành chính của V8. ScheduleGrid.vue và style.css dùng chung định dạng chữ T với nhóm hành chính, riêng nhóm toàn phần (kể cả phụ trách) có nền tím nhạt #EEE4FF, ưu tiên màu hôm nay và nền vàng ô đổi ca. BKĐ giữ màu cam #B45309, cỡ chữ và độ đậm giống T. T nhóm bán phần và Khác giữ màu cũ. Mẫu trình ký vẫn ẩn BKĐ. excel.ts định dạng lịch và mẫu trình ký. sheets-grid.js định dạng ô, sheets.js đổi phiên bản để đồng bộ lại các tháng đã công bố. Không đổi D1, tính công hay Solver.

Kiểm thử local 28 PASS, 0 FAIL (16 frontend và 12 Excel/Sheets, kiểm tra trong planning.mjs, excel.test.js và sheets.test.js). Build đạt, còn cảnh báo gói trên 500 kB. Khi nghiệm thu, so sánh T ở ba nhóm, màu đỏ hôm nay và nền vàng ô đổi ca, đối chiếu Excel và Sheet sau đồng bộ.

## Quyền xem lịch công bố của nhân viên

CalendarBoard.vue chỉ hiển thị lần 2 và chính thức trong Lịch công bố cho employee. catalog.js giới hạn API proposed ở registration, second và final, bỏ bản đầy đủ lần 1 khỏi trường before của lần 2. Giữ lịch sử đổi ca, dấu ô thay đổi, quyền đăng ký và Lịch thực tế. Admin và viewer giữ quyền cũ.

Nghiệm thu bằng tài khoản nhân viên đã liên kết. Khi đang mở đổi ca, thử đổi ở lần 2. Sau khi chốt, kiểm tra lịch chính thức chỉ xem và đổi ca trên Lịch thực tế. Kiểm tra API first và optimized trả 403. Kiểm thử local 19 PASS, 0 FAIL (15 frontend, 4 backend và D1, cập nhật planning.mjs và board-access.test.js). Build đạt, còn cảnh báo gói trên 500 kB. Không đổi D1 hay Solver.

## Quyền xem và đăng ký theo tháng

V8 dùng is_open và hạn đăng ký để kiểm soát ghi. V10 thêm is_visible cho riêng Lịch đăng ký. Chạy migration 0020_registration_visibility.sql trước khi cập nhật Worker. Các năm hiện có được phép xem, giữ nguyên ngày và trạng thái mở đăng ký, kể cả tháng trước đây chưa có bản ghi (đóng). Năm mới mặc định mở cả hai, không giới hạn ngày cho tới khi Admin đặt. Muốn đăng ký cần có lịch nền, đủ quyền và còn trong thời hạn. Khi đã công bố, không mở lại đăng ký chỉ bằng checkbox.

- WindowsDialog.vue và types.ts thêm hai ô chọn, lưu các tháng thay đổi. Nút Mặc định (01/12 – 20) vẫn áp lịch hạn mẫu và bật cả hai quyền cho tháng chưa bị khóa bởi công bố.
- boards.js, catalog.js, operations.js và registrations.js kiểm soát xem, ghi và thời hạn. import-v8.js bỏ qua cột mới khi đọc CSDL V8.
- board-access.test.js, employee-migration.test.js, v8-db.test.js, planning.mjs và dates.test.mjs kiểm tra phân quyền, chuyển đổi dữ liệu và popup.

Nghiệm thu bằng tài khoản nhân viên liên kết trên tháng có lịch nền. Tắt Đăng ký và kiểm tra vẫn xem được nhưng không thể ghi. Tắt Xem lịch rồi tải lại, kiểm tra thông báo khóa và API trả 403. Tích lại Đăng ký để tự bật Xem lịch. Kiểm tra Admin vẫn xem được và tab công bố, thực tế vẫn hoạt động. Không đổi dữ liệu lịch hay Solver.

Kiểm thử local 117 PASS, 0 FAIL (101 backend gồm D1 local, 16 frontend). Build đạt, còn cảnh báo gói trên 500 kB. Chưa nghiệm thu trên web thật.

## Hướng dẫn sử dụng

App.vue, state.ts và types.ts khai báo mục cuối menu và đường dẫn #guide cho Admin, Nhân viên và Chỉ xem. GuideView.vue tải nội dung khi mở tab. Không thay quyền nghiệp vụ, API, D1 hoặc Solver.

- Sửa frontend/public/huong-dan/huong-dan.md bằng UTF-8. Mỗi mục bắt đầu bằng `## Tên mục`. Mỗi dòng là một đoạn, dùng `**Nhãn**` ở đầu dòng để in đậm. Dùng bảng hai cột như ví dụ gộp và tách ca. Giữ tên các màu và ký hiệu 👑, ★ để hiện đúng mẫu màu và biểu tượng. Không dùng HTML hoặc cú pháp Markdown khác.
- Thay frontend/public/huong-dan/quy-trinh.png bằng sơ đồ PNG cùng tên. Không đưa dữ liệu nội bộ nhạy cảm vào tài nguyên tĩnh. Build và deploy lại sau khi cập nhật.

Kiểm thử local trong frontend/tests/planning.mjs và dates.test.mjs đạt 17/17, 0 lỗi. Build đạt, còn cảnh báo gói trên 500 kB. Preview trả HTTP 200 cho cả hai tệp, nội dung khớp bản nguồn. Nghiệm thu bằng cách mở mục dưới Thông tin cá nhân, phóng to sơ đồ và mở từng mục trên máy tính, điện thoại.
