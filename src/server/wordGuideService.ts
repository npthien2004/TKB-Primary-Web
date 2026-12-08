import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertInchesToTwip,
} from 'docx';

const NAVY = '1E3A5F';
const SLATE_DARK = '0F172A';
const SLATE_MUTED = '475569';
const BORDER_COLOR = 'CBD5E1';
const LIGHT_BG = 'F1F5F9';
const ACCENT_BG = 'EFF6FF';
const FONT_NAME = 'Times New Roman';

const TABLE_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  left: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  right: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
};

function pText(
  text: string,
  opts?: {
    bold?: boolean;
    italics?: boolean;
    size?: number;
    color?: string;
    spaceBefore?: number;
    spaceAfter?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
  }
) {
  return new Paragraph({
    alignment: opts?.align ?? AlignmentType.LEFT,
    spacing: {
      before: opts?.spaceBefore ?? 40,
      after: opts?.spaceAfter ?? 80,
      line: 276,
    },
    children: [
      new TextRun({
        text,
        font: FONT_NAME,
        size: opts?.size ?? 24,
        bold: opts?.bold ?? false,
        italics: opts?.italics ?? false,
        color: opts?.color ?? SLATE_DARK,
      }),
    ],
  });
}

function stepHeading(stepNum: number, title: string) {
  return new Paragraph({
    spacing: { before: 220, after: 90, line: 276 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 8, color: NAVY, space: 4 },
    },
    keepNext: true,
    children: [
      new TextRun({
        text: `BƯỚC ${stepNum}: ${title.toUpperCase()}`,
        font: FONT_NAME,
        size: 26,
        bold: true,
        color: NAVY,
      }),
    ],
  });
}

function subHeading(title: string) {
  return new Paragraph({
    spacing: { before: 120, after: 50, line: 276 },
    keepNext: true,
    children: [
      new TextRun({
        text: title,
        font: FONT_NAME,
        size: 24,
        bold: true,
        color: SLATE_DARK,
      }),
    ],
  });
}

function bulletItem(lead: string, body: string) {
  return new Paragraph({
    spacing: { before: 30, after: 60, line: 276 },
    indent: { left: 420, hanging: 220 },
    children: [
      new TextRun({
        text: '•  ',
        font: FONT_NAME,
        size: 24,
        bold: true,
        color: NAVY,
      }),
      ...(lead
        ? [
            new TextRun({
              text: `${lead}: `,
              font: FONT_NAME,
              size: 24,
              bold: true,
              color: SLATE_DARK,
            }),
          ]
        : []),
      new TextRun({
        text: body,
        font: FONT_NAME,
        size: 24,
        color: SLATE_DARK,
      }),
    ],
  });
}

function noteBox(title: string, body: string) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: 'BFDBFE' },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'BFDBFE' },
      right: { style: BorderStyle.SINGLE, size: 4, color: 'BFDBFE' },
      left: { style: BorderStyle.SINGLE, size: 24, color: NAVY },
    },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: ACCENT_BG },
            margins: { top: 100, bottom: 100, left: 160, right: 140 },
            children: [
              new Paragraph({
                spacing: { before: 0, after: 40, line: 260 },
                children: [
                  new TextRun({
                    text: title,
                    font: FONT_NAME,
                    size: 23,
                    bold: true,
                    color: NAVY,
                  }),
                ],
              }),
              new Paragraph({
                spacing: { before: 0, after: 0, line: 260 },
                children: [
                  new TextRun({
                    text: body,
                    font: FONT_NAME,
                    size: 22,
                    color: SLATE_DARK,
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function makeStyledTable(
  headers: string[],
  rows: string[][],
  colWidthsPercent?: number[],
  centerCols: number[] = []
) {
  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map((h, i) => {
      return new TableCell({
        width: colWidthsPercent ? { size: colWidthsPercent[i], type: WidthType.PERCENTAGE } : undefined,
        shading: { type: ShadingType.CLEAR, color: 'auto', fill: NAVY },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 80, bottom: 80, left: 110, right: 110 },
        children: [
          new Paragraph({
            alignment: centerCols.includes(i) ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { before: 0, after: 0, line: 240 },
            children: [
              new TextRun({
                text: h,
                font: FONT_NAME,
                size: 22,
                bold: true,
                color: 'FFFFFF',
              }),
            ],
          }),
        ],
      });
    }),
  });

  const dataRows = rows.map(
    (rowData, rIdx) =>
      new TableRow({
        children: rowData.map((cellText, cIdx) => {
          return new TableCell({
            width: colWidthsPercent ? { size: colWidthsPercent[cIdx], type: WidthType.PERCENTAGE } : undefined,
            shading:
              rIdx % 2 === 1
                ? { type: ShadingType.CLEAR, color: 'auto', fill: LIGHT_BG }
                : undefined,
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 70, bottom: 70, left: 110, right: 110 },
            children: [
              new Paragraph({
                alignment: centerCols.includes(cIdx) ? AlignmentType.CENTER : AlignmentType.LEFT,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new TextRun({
                    text: cellText,
                    font: FONT_NAME,
                    size: 22,
                    bold: cIdx === 0,
                    color: SLATE_DARK,
                  }),
                ],
              }),
            ],
          });
        }),
      })
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: TABLE_BORDERS,
    rows: [headerRow, ...dataRows],
  });
}

export async function generateWorkflowGuideDocx(): Promise<Buffer> {
  const today = new Date();
  const dateStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;

  const doc = new Document({
    creator: 'TKB Primary Web',
    title: 'Quy trình sử dụng phần mềm xếp thời khóa biểu tiểu học',
    description: 'Tài liệu hướng dẫn các bước sử dụng phần mềm TKB Primary Web',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips (210mm)
              height: 16838, // A4 height in twips (297mm)
            },
            margin: {
              top: convertInchesToTwip(0.75),
              bottom: convertInchesToTwip(0.75),
              left: convertInchesToTwip(0.95),
              right: convertInchesToTwip(0.75),
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR, space: 4 },
                },
                children: [
                  new TextRun({
                    text: 'Tài liệu hướng dẫn vận hành – Phần mềm TKB Primary Web',
                    font: FONT_NAME,
                    size: 19,
                    italics: true,
                    color: SLATE_MUTED,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                border: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR, space: 4 },
                },
                children: [
                  new TextRun({
                    text: 'TKB Primary Web – Quy trình xếp thời khóa biểu tiểu học   |   Trang ',
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                  new TextRun({
                    text: ' / ',
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          // Title Header Block
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 40, after: 40 },
            children: [
              new TextRun({
                text: 'QUY TRÌNH SỬ DỤNG PHẦN MỀM',
                font: FONT_NAME,
                size: 30,
                bold: true,
                color: NAVY,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 80 },
            children: [
              new TextRun({
                text: 'XẾP THỜI KHÓA BIỂU TRƯỜNG TIỂU HỌC (TKB PRIMARY WEB)',
                font: FONT_NAME,
                size: 28,
                bold: true,
                color: NAVY,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 200 },
            border: {
              bottom: { style: BorderStyle.DOUBLE, size: 6, color: NAVY, space: 8 },
            },
            children: [
              new TextRun({
                text: `Đối tượng áp dụng: Ban giám hiệu và Giáo viên phụ trách xếp thời khóa biểu   |   Ngày xuất tài liệu: ${dateStr}`,
                font: FONT_NAME,
                size: 21,
                italics: true,
                color: SLATE_MUTED,
              }),
            ],
          }),

          // Summary Table
          pText('TÓM TẮT LỘ TRÌNH 8 BƯỚC THỰC HIỆN', {
            bold: true,
            size: 24,
            color: NAVY,
            spaceBefore: 120,
            spaceAfter: 80,
          }),
          makeStyledTable(
            ['Bước', 'Giai đoạn thực hiện', 'Màn hình trên phần mềm', 'Kết quả cần đạt'],
            [
              ['Bước 1', 'Đăng nhập & Thiết lập năm học', 'Năm học', 'Chọn đúng năm học đang làm việc'],
              ['Bước 2', 'Khai báo danh mục nền', 'Phòng học, Giáo viên, Lớp học, Môn học', 'Đủ phòng, GV, lớp, môn & định mức khối'],
              ['Bước 3', 'Phân công chuyên môn', 'Phân công chuyên môn', 'Tổng tiết từng lớp khớp 100% định mức'],
              ['Bước 4', 'Cấu hình khung giờ & ràng buộc', 'Khung giờ, Ràng buộc, Tiết khóa', 'Đúng khung tiết, ưu tiên & tiết cố định'],
              ['Bước 5', 'Kiểm tra dữ liệu & Xếp tự động', 'Kiểm tra dữ liệu, Xếp lịch tự động', '0 lỗi chặn, phương án 0 vi phạm cứng'],
              ['Bước 6', 'Rà soát & Tinh chỉnh thủ công', 'Xem & Điều chỉnh TKB', 'Lịch lớp, GV, phòng hợp lý, không trùng'],
              ['Bước 7', 'Trình duyệt & Phê duyệt', 'Phê duyệt TKB', 'Ban giám hiệu phê duyệt phương án'],
              ['Bước 8', 'Xuất Excel, In ấn & Khóa năm', 'Báo cáo & Xuất Excel, Năm học', 'Ban hành bản in/Excel và khóa năm học'],
            ],
            [11, 27, 29, 33],
            [0]
          ),

          // STEP 1
          stepHeading(1, 'Đăng nhập và Thiết lập năm học'),
          bulletItem(
            'Đăng nhập hệ thống',
            'Truy cập phần mềm và đăng nhập bằng tài khoản Google đã được cấp quyền (Quản trị viên, Ban giám hiệu hoặc Cán bộ xếp thời khóa biểu).'
          ),
          bulletItem(
            'Khởi tạo năm học',
            'Vào mục "Năm học", chọn một trong ba cách: (1) Tạo năm học mới hoàn toàn; (2) Sao chép cấu trúc từ năm học trước (giữ lại môn học, phòng học, khung giờ, ràng buộc); hoặc (3) Tạo dữ liệu mẫu để tập huấn/kiểm thử.'
          ),
          bulletItem(
            'Chọn năm học làm việc',
            'Kiểm tra thanh chọn năm học ở phía trên cùng màn hình để chắc chắn mọi thao tác nhập liệu đều đang nằm trong đúng năm học mong muốn.'
          ),

          // STEP 2
          stepHeading(2, 'Khai báo danh mục nền (theo đúng thứ tự)'),
          pText(
            'Nên nhập dữ liệu theo trình tự: Phòng học → Giáo viên → Lớp học → Môn học để các danh mục tự động liên kết với nhau.',
            { italics: true, color: SLATE_MUTED, spaceAfter: 60 }
          ),

          subHeading('2.1. Quản lý Phòng học & Quy ước đánh mã số phòng'),
          bulletItem(
            'Khai báo phòng',
            'Vào mục "Phòng học" để thêm đầy đủ phòng của GVCN cho từng lớp (ví dụ: P101, P102, hoặc PL1-P01 ở điểm lẻ) và các phòng chức năng (P-TIN1, P-TA1, P-AN1, P-MT1, SAN-TD...). Có thể nhấn "Hướng dẫn đánh mã phòng (.docx)" ngay trên màn hình Phòng học để in tài liệu quy ước chuẩn.'
          ),
          bulletItem(
            'Cập nhật / Xóa phòng',
            'Có thể chỉnh sửa sức chứa, chuyển trạng thái "Đang bảo trì" hoặc nhấn biểu tượng thùng rác để xóa phòng không còn sử dụng.'
          ),

          subHeading('2.2. Quản lý Giáo viên & Nhập từ Excel'),
          bulletItem(
            'Nguyên tắc mã duy nhất',
            'Mỗi giáo viên chỉ có 01 Mã GV duy nhất trong năm học (kể cả khi kiêm nhiệm nhiều vai trò hay dạy nhiều môn).'
          ),
          bulletItem(
            'Nhập nhanh từ Excel',
            'Nhấn nút "Nhập từ Excel" trên màn hình Giáo viên → tải file mẫu "01_DanhSach_GiaoVien.xlsx" → điền danh sách → chọn chế độ "Chỉ thêm mới" hoặc "Cập nhật hồ sơ nếu trùng Mã GV" → kiểm tra bản xem trước (nếu có lỗi dòng/cột có thể tải báo cáo lỗi .xlsx để sửa) → xác nhận lưu.'
          ),
          bulletItem(
            'Định mức tiết chuẩn & Giảm tiết (Quy định Bộ GD&ĐT + BGH)',
            'Định mức chuẩn giáo viên tiểu học là 24 tiết/tuần. Hệ thống tự động giảm trừ: Giáo viên chủ nhiệm (-4 tiết/tuần), Tổ trưởng (-3 tiết/tuần), Tổ phó (-1 tiết/tuần). Đối với giáo viên kiêm nhiệm nhiệm vụ khác của nhà trường (ví dụ: quản lý phần mềm hồ sơ cán bộ công chức giảm 2 tiết/tuần), Ban giám hiệu khai báo trực tiếp trong hồ sơ giáo viên để tự động khấu trừ vào định mức thực dạy. Mỗi giáo viên được phân công giảng dạy tối đa 7 tiết/ngày (gồm tối đa 4 tiết buổi sáng và 3 tiết buổi chiều).'
          ),
          bulletItem(
            'Khai báo giờ bận & xóa hàng loạt',
            'Mở chỉnh sửa từng giáo viên để đánh dấu các khung giờ không thể giảng dạy (giờ bận). Khi cần dọn danh sách, tích chọn nhiều giáo viên ở đầu dòng và nhấn "Xóa giáo viên đã chọn".'
          ),

          pText('Bảng mã vai trò chuẩn khi nhập cột VaiTro trong tệp Excel giáo viên:', {
            bold: true,
            size: 23,
            color: NAVY,
            spaceBefore: 100,
            spaceAfter: 60,
          }),
          makeStyledTable(
            ['Mã vai trò', 'Ý nghĩa đầy đủ', 'Ghi chú sử dụng trong Excel'],
            [
              ['GVCN', 'Giáo viên chủ nhiệm', 'Có thể ghép nhiều vai trò bằng dấu phẩy (VD: GVCN,TT)'],
              ['GVBM', 'Giáo viên bộ môn', 'Giá trị mặc định nếu để trống cột VaiTro'],
              ['Kiêm nhiệm', 'Giáo viên kiêm nhiệm', 'Dạy thêm môn ngoài chuyên môn chính'],
              ['TPT', 'Giáo viên Tổng phụ trách', 'Hệ thống tự chuẩn hóa thành "Tổng phụ trách"'],
              ['HP', 'Hiệu phó', 'Phó Hiệu trưởng tham gia giảng dạy theo định mức'],
              ['HT', 'Hiệu trưởng', 'Hiệu trưởng tham gia giảng dạy theo định mức'],
              ['TT', 'Tổ trưởng', 'Tổ trưởng chuyên môn'],
              ['TP', 'Tổ phó', 'Tổ phó chuyên môn'],
              ['BGH', 'Ban giám hiệu', 'Vai trò chung cho lãnh đạo nhà trường'],
            ],
            [18, 34, 48],
            [0]
          ),

          subHeading('2.3. Quản lý Lớp học, Nhập Excel & Xóa đồng loạt'),
          bulletItem(
            'Thiết lập lớp học & Nhập từ Excel',
            'Vào mục "Lớp học & GVCN", tạo danh sách lớp từ Khối 1 đến Khối 5 hoặc nhấn "Nhập từ Excel" để tải tệp mẫu "02_DanhSach_Lop.xlsx" (có sẵn sheet HuongDan chi tiết từng cột), gắn Giáo viên chủ nhiệm (mỗi GVCN phụ trách tối đa 1 lớp) và Phòng của GVCN (mỗi lớp gắn 1 phòng cố định). Khi cần dọn danh sách, tích chọn nhiều lớp và nhấn "Xóa lớp đã chọn" để xóa đồng loạt.'
          ),
          bulletItem(
            'Lớp ở điểm lẻ & Dự phòng Chiều Thứ 6 (tuần chẵn)',
            'Với lớp học tại điểm lẻ cần sang điểm chính học Tin học (được phép học 2 tiết liên tục, kèm môn khác cho đến hết buổi và theo quy luật tuần chẵn/lẻ), chọn loại "Điểm lẻ" và bật quy tắc ghép buổi. Trường hợp đặc biệt nếu không xếp được lịch học Tin học từ Sáng Thứ 2 đến Sáng Thứ 6 tại điểm chính, hệ thống tự động kích hoạt dự phòng cho lớp đến điểm chính học 2 tiết Tin học liên tục vào Chiều Thứ 6 các tuần chẵn.'
          ),

          subHeading('2.4. Môn học & Định mức số tiết/tuần'),
          bulletItem(
            'Quy tắc từng môn & Dự phòng phòng của GVCN',
            'Vào mục "Môn học & Định mức", kiểm tra buổi được phép/ưu tiên (sáng hoặc chiều), số tiết tối đa trong ngày, cho phép dạy liên tiếp hay không, và loại phòng chức năng. Với các phân môn chuyên biệt có thể dạy tại lớp (như Tiếng Anh, Âm nhạc, Mỹ thuật...), bật tùy chọn "Thiếu phòng chức năng thì giáo viên đến phòng của GVCN dạy" để hệ thống không bị chặn khi thiếu phòng chức năng.'
          ),
          bulletItem(
            'Định mức theo khối',
            'Nhập chính xác số tiết/tuần cho từng môn ở từng khối (Khối 1 đến Khối 5) và bấm lưu.'
          ),

          // STEP 3
          stepHeading(3, 'Phân công chuyên môn'),
          bulletItem(
            'Nhập và chỉnh sửa phân công',
            'Vào mục "Phân công chuyên môn" để thêm bản ghi phân công (Giáo viên – Lớp – Môn học – Số tiết/tuần – Loại phân công). Trên danh sách chi tiết, nhấn biểu tượng bút chì để thay đổi giáo viên, lớp, môn hoặc số tiết bất kỳ lúc nào.'
          ),
          bulletItem(
            'Cân đối theo Giáo viên',
            'Mở tab "Tổng hợp theo Giáo viên" để đối chiếu tổng tiết phân công với định mức từng người; nhấn "Xem & sửa" hoặc "+ Giao tiết" để điều chỉnh trực tiếp.'
          ),
          bulletItem(
            'Đối chiếu theo Lớp',
            'Mở tab "Tổng hợp theo Lớp" và kiểm tra cột trạng thái: mọi lớp phải ở trạng thái "Khớp định mức" (không thừa, không thiếu tiết) trước khi chạy xếp lịch.'
          ),

          // STEP 4
          stepHeading(4, 'Cấu hình Khung giờ, Ràng buộc và Tiết khóa cố định'),
          bulletItem(
            'Khung thời gian',
            'Vào mục "Khung thời gian" để bật/tắt các tiết học trong tuần (mặc định tiểu học 5 buổi sáng × 4 tiết, 4 buổi chiều × 3 tiết, nghỉ chiều Thứ 6) và điều chỉnh giờ vào/ra tiết.'
          ),
          bulletItem(
            'Ràng buộc xếp lịch',
            'Vào mục "Ràng buộc", giữ bật toàn bộ ràng buộc cứng (chống trùng lịch giáo viên, trùng lớp, trùng phòng chức năng, tôn trọng giờ bận) và kéo thanh trọng số cho các ưu tiên mềm (giảm tiết trống xen giữa, ưu tiên môn chính buổi sáng, rải đều môn trong tuần...).'
          ),
          bulletItem(
            'Tiết khóa cố định (nếu có)',
            'Vào mục "Tiết khóa cố định" để cố định trước các tiết bắt buộc (ví dụ: Hoạt động trải nghiệm/Chào cờ sáng Thứ 2 tiết 1, Sinh hoạt lớp chiều Thứ 5 tiết 3...) ở mức Khóa cứng hoặc Khóa mềm.'
          ),

          // STEP 5
          stepHeading(5, 'Kiểm tra hợp lệ dữ liệu và Chạy xếp TKB tự động'),
          bulletItem(
            'Kiểm tra trước khi xếp',
            'Vào mục "Kiểm tra dữ liệu" để hệ thống tự rà soát các lỗi chặn (lớp thiếu/thừa tiết, giáo viên có tổng tiết vượt số tiết rảnh, phòng chức năng quá tải...). Xử lý hết toàn bộ lỗi màu đỏ trước khi chạy thuật toán.'
          ),
          bulletItem(
            'Chạy xếp tự động',
            'Vào mục "Xếp lịch tự động", đặt tên phương án (VD: "Phương án HK1 – Lần 1"), chọn chiến lược tối ưu (Cân bằng, Giảm tiết trống GV, Ưu tiên môn chính buổi sáng...) rồi nhấn "Chạy xếp thời khóa biểu".'
          ),
          bulletItem(
            'So sánh nhiều phương án',
            'Có thể chạy 2–3 phương án với chiến lược khác nhau để so sánh điểm chất lượng, số tiết trống giáo viên và đảm bảo phương án chọn có 0 vi phạm ràng buộc cứng.'
          ),

          // STEP 6
          stepHeading(6, 'Rà soát và Tinh chỉnh thủ công'),
          bulletItem(
            'Xem đa chiều',
            'Vào mục "Xem & Điều chỉnh TKB" để kiểm tra lịch theo Toàn trường, từng Lớp, từng Giáo viên hoặc từng Phòng chức năng.'
          ),
          bulletItem(
            'Đổi tiết & Thỏa thuận đổi phòng chức năng / phòng của GVCN',
            'Khi cần điều chỉnh thủ công, chọn tiết nguồn và ô đích để hoán đổi/di chuyển (hệ thống tự kiểm tra xung đột). Riêng trường hợp có nhiều giáo viên cùng dạy một phân môn trong cùng tiết khi thiếu phòng chức năng (ví dụ: 1 phòng Tiếng Anh nhưng có 2 giáo viên dạy Sáng Thứ 2), nhấn biểu tượng đổi phòng (↔) ngay trên ô tiết để hai giáo viên thỏa thuận ai dạy phòng chức năng, ai dạy tại phòng của GVCN.'
          ),

          // STEP 7
          stepHeading(7, 'Trình duyệt và Phê duyệt chính thức'),
          bulletItem(
            'Gửi duyệt',
            'Sau khi hoàn thiện, cán bộ xếp TKB vào mục "Phê duyệt TKB", chọn phương án tốt nhất và nhấn "Gửi duyệt" lên Ban giám hiệu.'
          ),
          bulletItem(
            'Ban giám hiệu phê duyệt',
            'Hiệu trưởng hoặc Phó Hiệu trưởng xem báo cáo tổng hợp và nhấn "Phê duyệt" để ban hành chính thức, hoặc nhấn "Từ chối" kèm ghi chú yêu cầu chỉnh sửa.'
          ),

          // STEP 8
          stepHeading(8, 'Xuất tệp Excel, In ấn và Khóa năm học'),
          bulletItem(
            'Xuất tệp Excel & In ấn',
            'Vào mục "Báo cáo & Xuất Excel", chọn phương án đã duyệt để tải về: TKB toàn trường & từng lớp, TKB từng giáo viên, Bảng phân công chuyên môn & tổng tiết GV, Báo cáo tiết trống; hoặc bấm "In trực tiếp / Lưu PDF" khổ ngang A4.'
          ),
          bulletItem(
            'Khóa năm học & Nhật ký',
            'Khi TKB đã ổn định, quản trị viên chuyển trạng thái năm học sang "Đã khóa" tại mục "Năm học" để tránh chỉnh sửa ngoài ý muốn. Mọi thao tác đều có thể tra cứu lại tại mục "Nhật ký hệ thống".'
          ),

          new Paragraph({ spacing: { before: 140, after: 60 }, children: [] }),
          noteBox(
            'LƯU Ý QUAN TRỌNG KHI XẾP LỊCH KHÔNG RA PHƯƠNG ÁN (INFEASIBLE)',
            'Nếu thuật toán báo không tìm được lịch thỏa mãn toàn bộ ràng buộc cứng, hãy kiểm tra 3 nguyên nhân phổ biến nhất: (1) Một giáo viên bộ môn bị đánh dấu quá nhiều giờ bận so với tổng tiết phải dạy; (2) Tổng số tiết dùng chung một phòng chức năng (như Tin học, Thể dục) vượt tổng số tiết mở trong tuần của phòng đó; (3) Nhiều tiết khóa cứng vô tình đụng cùng một giáo viên hoặc cùng một lớp.'
          ),

          // Quick Printable Checklist
          pText('PHIẾU KIỂM TRA NHANH DÀNH CHO NGƯỜI XẾP TKB (IN ĐỂ ĐÁNH DẤU)', {
            bold: true,
            size: 24,
            color: NAVY,
            spaceBefore: 200,
            spaceAfter: 80,
          }),
          makeStyledTable(
            ['Kiểm tra', 'Nội dung cần xác nhận trước khi công bố TKB', 'Ghi chú'],
            [
              ['☐', 'Đã chọn đúng năm học và cập nhật đủ danh sách Phòng của GVCN & Phòng chức năng', ''],
              ['☐', 'Đủ hồ sơ Giáo viên (mỗi người 1 mã duy nhất), đúng vai trò, định mức và giờ bận', ''],
              ['☐', 'Mỗi lớp đã gắn đúng 1 GVCN và 1 Phòng của GVCN', ''],
              ['☐', 'Tất cả các lớp có tổng tiết phân công khớp 100% với định mức khối', ''],
              ['☐', 'Màn hình "Kiểm tra dữ liệu" báo 0 lỗi nghiêm trọng', ''],
              ['☐', 'Phương án TKB được chọn có 0 vi phạm ràng buộc cứng', ''],
              ['☐', 'Đã gửi Ban giám hiệu phê duyệt và xuất đủ tệp Excel/bản in gửi giáo viên', ''],
            ],
            [12, 68, 20],
            [0]
          ),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return Buffer.from(buffer);
}

export async function generateRoomCodingGuideDocx(): Promise<Buffer> {
  const today = new Date();
  const dateStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;

  const doc = new Document({
    creator: 'TKB Primary Web',
    title: 'Hướng dẫn quy ước đánh mã số phòng học và phòng chức năng',
    description: 'Tài liệu hướng dẫn đặt mã phòng chuẩn khi nhập liệu vào phần mềm TKB Primary Web',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips
              height: 16838, // A4 height in twips
            },
            margin: {
              top: convertInchesToTwip(0.75),
              bottom: convertInchesToTwip(0.75),
              left: convertInchesToTwip(0.95),
              right: convertInchesToTwip(0.75),
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR, space: 4 },
                },
                children: [
                  new TextRun({
                    text: 'Hướng dẫn đánh mã số phòng học – Phần mềm TKB Primary Web',
                    font: FONT_NAME,
                    size: 19,
                    italics: true,
                    color: SLATE_MUTED,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                border: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR, space: 4 },
                },
                children: [
                  new TextRun({
                    text: 'TKB Primary Web – Quy ước đánh mã số phòng học tiểu học   |   Trang ',
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                  new TextRun({
                    text: ' / ',
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    font: FONT_NAME,
                    size: 19,
                    color: SLATE_MUTED,
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 40, after: 40 },
            children: [
              new TextRun({
                text: 'HƯỚNG DẪN CÁCH ĐÁNH MÃ SỐ PHÒNG HỌC',
                font: FONT_NAME,
                size: 30,
                bold: true,
                color: NAVY,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 80 },
            children: [
              new TextRun({
                text: 'PHÒNG CỦA GVCN & PHÒNG CHỨC NĂNG TRÊN TKB PRIMARY WEB',
                font: FONT_NAME,
                size: 26,
                bold: true,
                color: NAVY,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 200 },
            border: {
              bottom: { style: BorderStyle.DOUBLE, size: 6, color: NAVY, space: 8 },
            },
            children: [
              new TextRun({
                text: `Tài liệu hướng dẫn nhập liệu Excel & quản trị danh mục phòng   |   Ngày xuất: ${dateStr}`,
                font: FONT_NAME,
                size: 21,
                italics: true,
                color: SLATE_MUTED,
              }),
            ],
          }),

          // Section 1
          stepHeading(1, 'Năm nguyên tắc chung khi đặt Mã phòng (MaPhong)'),
          bulletItem(
            'Duy nhất trong năm học',
            'Mỗi phòng vật lý (cả điểm chính, điểm lẻ và sân bãi) chỉ có đúng 01 mã phòng duy nhất, không được đặt trùng nhau.'
          ),
          bulletItem(
            'Viết HOA, không dấu, không khoảng trắng',
            'Chỉ sử dụng chữ cái không dấu (A–Z), chữ số (0–9) và dấu gạch ngang (-). Ví dụ đúng: P101, PL1-P01, P-TIN1. Ví dụ sai: "Phòng 101", "P 101", "P-ÂmNhạc".'
          ),
          bulletItem(
            'Ngắn gọn, dễ đọc trên bản in TKB',
            'Độ dài tối đa 24 ký tự (khuyên dùng 4–10 ký tự) để hiển thị gọn gàng trong từng ô tiết thời khóa biểu và tệp Excel xuất ra.'
          ),
          bulletItem(
            'Phân biệt rõ Phòng của GVCN và Phòng chức năng',
            'Phòng cố định của từng lớp dùng tiền tố P hoặc A/B/PL (loại homeroom); phòng bộ môn/sân bãi dùng tiền tố gợi nhớ môn học như P-TIN, P-TA, P-AN, P-MT, SAN-TD.'
          ),
          bulletItem(
            'Đồng nhất giữa các tệp Excel',
            'Mã phòng khai báo ở cột MaPhong trong tệp "07_DanhSach_PhongHoc.xlsx" phải trùng khớp từng ký tự với cột MaPhongGVCN trong tệp "02_DanhSach_Lop.xlsx".'
          ),

          // Section 2
          stepHeading(2, 'Bảng 7 mã Loại phòng (LoaiPhong) trong phần mềm'),
          pText(
            'Khi nhập tệp Excel "07_DanhSach_PhongHoc.xlsx" (hoặc cấu hình môn học), cột LoaiPhong dùng các mã chuẩn dưới đây (phần mềm cũng hỗ trợ tự nhận diện tên tiếng Việt tương ứng):',
            { spaceAfter: 80 }
          ),
          makeStyledTable(
            ['Mã LoaiPhong', 'Tên hiển thị tiếng Việt', 'Công dụng chính', 'Gợi ý đặt MaPhong'],
            [
              ['homeroom', 'Phòng của GVCN', 'Phòng học cố định gắn 1-1 cho từng lớp (Toán, Tiếng Việt, Đạo đức, TN&XH... và nơi dạy thay khi thiếu phòng chức năng)', 'P101, P202, PL1-P01'],
              ['it', 'Phòng Tin học', 'Phòng máy vi tính dạy môn Tin học (mặc định bắt buộc phòng riêng)', 'P-TIN1, P-TIN2'],
              ['english', 'Phòng Ngoại ngữ', 'Phòng chức năng dạy Tiếng Anh (có thể về phòng GVCN nếu thiếu phòng)', 'P-TA1, P-TA2'],
              ['music', 'Phòng Âm nhạc', 'Phòng chức năng dạy Âm nhạc (có thể về phòng GVCN nếu thiếu phòng)', 'P-AN1'],
              ['art', 'Phòng Mỹ thuật', 'Phòng chức năng dạy Mỹ thuật (có thể về phòng GVCN nếu thiếu phòng)', 'P-MT1'],
              ['pe', 'Sân Thể dục / Đa năng', 'Khu vực ngoài trời hoặc nhà tập đa năng dạy Giáo dục thể chất', 'SAN-TD, SAN-TD2'],
              ['multipurpose', 'Phòng đa năng', 'Phòng sinh hoạt chung / Hội trường / Hoạt động trải nghiệm', 'P-DN1, HOI-TRUONG'],
            ],
            [17, 23, 39, 21],
            [0]
          ),

          // Section 3
          stepHeading(3, 'Quy ước đánh mã cho Phòng của GVCN (homeroom)'),
          subHeading('3.1. Trường chỉ có 1 điểm trường (hoặc tại Điểm chính)'),
          bulletItem(
            'Cách 1 – Theo Tầng & Số phòng (Khuyên dùng)',
            'Cấu trúc P + [Số tầng] + [Số thứ tự 2 chữ số]. Ví dụ: Tầng 1 gồm P101, P102, P103, P104; Tầng 2 gồm P201, P202, P203; Tầng 3 gồm P301, P302.'
          ),
          bulletItem(
            'Cách 2 – Theo Dãy nhà + Tầng + Số phòng',
            'Dùng khi trường có nhiều dãy phòng học (Dãy A, Dãy B). Ví dụ: A101, A102 (Dãy A, tầng 1); B201, B202 (Dãy B, tầng 2).'
          ),
          bulletItem(
            'Cách 3 – Gắn trực tiếp theo tên lớp',
            'Dùng khi phòng không đánh số cửa cố định: P-1A, P-1B, P-2A, ..., P-5C. (Lưu ý: nếu sang năm học mới lớp đổi phòng thì tên phòng cần cập nhật lại).'
          ),

          subHeading('3.2. Trường có nhiều điểm lẻ (thôn / ấp / bản)'),
          bulletItem(
            'Cấu trúc chuẩn',
            'PL[Số thứ tự điểm lẻ]-P[Số phòng] hoặc viết tắt tên thôn/ấp: PL1-P01, PL1-P02 (Điểm lẻ 1 – Phòng 1, 2); PL2-P01 (Điểm lẻ 2 – Phòng 1); hoặc T2-P01 (Điểm lẻ Thôn 2 – Phòng 1).'
          ),
          bulletItem(
            'Lợi ích khi xếp TKB',
            'Nhìn mã phòng biết ngay lớp đang học tại điểm chính hay điểm lẻ; khi lớp điểm lẻ sang điểm chính học Tin học (tuần chẵn), hệ thống tự gán phòng P-TIN1 tại điểm chính và giữ phòng PL1-P01 cho các buổi học tại điểm lẻ.'
          ),

          // Section 4
          stepHeading(4, 'Quy ước đánh mã cho Phòng chức năng & Sân bãi'),
          makeStyledTable(
            ['Nhóm phòng chức năng', 'Cấu trúc mã gợi ý', 'Ví dụ chuẩn', 'Sức chứa gợi ý'],
            [
              ['Phòng Tin học', 'P-TIN + [STT]', 'P-TIN1, P-TIN2', '35 – 40 máy/HS'],
              ['Phòng Tiếng Anh / Ngoại ngữ', 'P-TA + [STT] hoặc P-NN + [STT]', 'P-TA1, P-TA2', '38 – 40 HS'],
              ['Phòng Âm nhạc', 'P-AN + [STT]', 'P-AN1', '40 HS'],
              ['Phòng Mỹ thuật', 'P-MT + [STT]', 'P-MT1', '40 HS'],
              ['Sân Thể dục / Nhà đa năng', 'SAN-TD + [STT nếu có nhiều sân]', 'SAN-TD, SAN-TD2', '80 – 120 HS'],
              ['Phòng đa năng / Hội trường', 'P-DN + [STT]', 'P-DN1', '60 – 100 HS'],
            ],
            [26, 29, 25, 20],
            [3]
          ),

          new Paragraph({ spacing: { before: 120, after: 40 }, children: [] }),
          noteBox(
            'LƯU Ý KHI TRƯỜNG THIẾU PHÒNG CHỨC NĂNG',
            'Nếu nhà trường chỉ có 01 phòng Tiếng Anh (P-TA1) nhưng cùng buổi có 02 giáo viên Tiếng Anh dạy 02 lớp song song, bạn vẫn chỉ khai báo đúng 01 phòng P-TA1 thực tế. Trong mục "Môn học & Định mức", giữ bật tùy chọn "Thiếu phòng chức năng thì giáo viên đến phòng của GVCN dạy" — phần mềm sẽ tự xếp 1 lớp tại P-TA1 và 1 lớp tại phòng của GVCN (và cho phép hai giáo viên thỏa thuận đổi phòng trực tiếp trên TKB).'
          ),

          // Section 5
          stepHeading(5, 'Ví dụ mẫu bảng phòng hoàn chỉnh & Quy trình nhập Excel'),
          pText(
            'Ví dụ trích đoạn bảng khai báo phòng cho trường Tiểu học có 1 Điểm chính và 1 Điểm lẻ:',
            { spaceAfter: 60 }
          ),
          makeStyledTable(
            ['MaPhong', 'TenPhong', 'LoaiPhong', 'SucChua', 'TrangThai'],
            [
              ['P101', 'Phòng 101 – Tầng 1 (Lớp 1A)', 'homeroom', '38', 'active'],
              ['P102', 'Phòng 102 – Tầng 1 (Lớp 1B)', 'homeroom', '38', 'active'],
              ['P201', 'Phòng 201 – Tầng 2 (Lớp 3A)', 'homeroom', '40', 'active'],
              ['PL1-P01', 'Phòng 1 – Điểm lẻ Thôn 2 (Lớp 3E)', 'homeroom', '32', 'active'],
              ['P-TIN1', 'Phòng Tin học 1 (Điểm chính)', 'it', '40', 'active'],
              ['P-TA1', 'Phòng Tiếng Anh 1', 'english', '40', 'active'],
              ['P-AN1', 'Phòng Âm nhạc', 'music', '40', 'active'],
              ['SAN-TD', 'Sân Thể dục (Điểm chính)', 'pe', '80', 'active'],
            ],
            [16, 38, 17, 13, 16],
            [0, 2, 3, 4]
          ),

          subHeading('Thứ tự nhập Excel để tự động liên kết không lỗi:'),
          bulletItem('Bước A', 'Tải mẫu "07_DanhSach_PhongHoc.xlsx" (có sẵn sheet HuongDan), điền toàn bộ phòng theo quy ước trên và nhập vào hệ thống trước.'),
          bulletItem('Bước B', 'Tải mẫu "01_DanhSach_GiaoVien.xlsx", điền danh sách giáo viên và nhập vào hệ thống.'),
          bulletItem('Bước C', 'Tải mẫu "02_DanhSach_Lop.xlsx", điền cột MaGVCN và cột MaPhongGVCN đúng bằng mã phòng loại homeroom đã khai báo ở Bước A (VD: P101, PL1-P01) rồi nhập vào mục Lớp học.'),

          subHeading('4 lỗi đặt mã phòng thường gặp cần tránh:'),
          bulletItem('Lỗi 1 – Dùng phòng chức năng làm phòng của GVCN', 'Không điền P-TIN1 hay P-TA1 vào cột MaPhongGVCN của lớp học; cột này chỉ nhận phòng loại homeroom.'),
          bulletItem('Lỗi 2 – Gõ thừa khoảng trắng hoặc gõ sai chữ O / số 0', 'Ví dụ phòng là P101 (số không) nhưng ở file Lớp gõ P1O1 (chữ O) sẽ khiến hệ thống báo không tìm thấy mã phòng.'),
          bulletItem('Lỗi 3 – Gán cùng 1 mã phòng homeroom cho 2 lớp', 'Mỗi lớp học 2 buổi/ngày phải có 1 phòng của GVCN riêng biệt; không thể gán P101 cho cả Lớp 1A và Lớp 1B.'),
          bulletItem('Lỗi 4 – Đặt trùng mã giữa Điểm chính và Điểm lẻ', 'Nếu điểm lẻ cũng có phòng số 1, phải đặt PL1-P01 thay vì đặt trùng P101 với điểm chính.'),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return Buffer.from(buffer);
}

