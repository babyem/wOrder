// Personalsidans texter på svenska och vietnamesiska. Varor, enheter och leverantörer översätts
// inte: de heter samma sak i lagret, på beställningen och hos leverantören. Det som står mellan
// ** ** blir fet stil (se BoldText).

export type StaffLanguage = 'sv' | 'vi'

const joinWith = (and: string) => (xs: string[]) =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${and} ${xs[xs.length - 1]}`

const svList = joinWith('och')
const viList = joinWith('và')
const svGoods = (n: number) => `${n} ${n === 1 ? 'vara' : 'varor'}`
const viGoods = (n: number) => `${n} mặt hàng`

const sv = {
  locale: 'sv-SE',

  // Sidhuvud, butik och namn
  subtitle: 'Intern beställning',
  language: 'Språk',
  pickStore: 'Välj butik',
  changeStore: 'Byt butik',
  changeName: 'Byt namn',
  whoAreYou: 'Vem är du?',
  noStaff: 'Ingen personal är upplagd för den här butiken.',
  startWithStore: 'Välj butik för att börja',
  startWithName: 'Välj ditt namn för att fortsätta',
  close: 'Stäng',

  // Larmet och bannern från en påminnelse
  alarm: 'Dags att beställa varor',
  alarmSkip: 'Ingen beställning i dag',
  alarmOrder: 'Beställ nu',
  reminderMissing: (vendors: string[]) => `Beställningen till ${svList(vendors)} saknas i dag`,
  reminderInCart: 'Förslaget ligger i korgen. Kolla antalen och skicka.',
  reminderAdd: 'Lägg till det ni behöver och skicka.',

  // AI-förslaget
  orderToday: 'Att beställa i dag',
  aiSuggestion: 'AI-förslag',
  aiNote: 'Gissat från era tidigare beställningar. Kontrollera innan du skickar.',
  isOrdered: (vendors: string[]) => `${svList(vendors)} är beställt`,
  nothingToday: 'Inget brukar beställas i dag.',
  nothingMore: 'Inget mer brukar beställas i dag.',
  missingSomething: 'Saknas något? Öppna leverantören nedan.',
  goods: svGoods,
  notToday: 'inte i dag',
  showGoods: (vendor: string) => `Visa varor från ${vendor}`,
  maybe: 'Kanske:',
  checkShelf: 'Kolla hyllan',
  lastTime: (day: string) => `senast ${day}`,
  inStock: 'Finns',
  outOfStock: 'Slut',
  review: (n: number) => `Granska ${svGoods(n)}`,

  // Listorna
  checkSuggestion: 'Kontrollera AI-förslaget',
  moreFrom: (vendor: string) => `Fler varor från ${vendor}`,
  allGoods: 'Alla varor',
  otherVendors: 'Andra leverantörer',
  noVendor: 'Övrigt',
  inCart: (n: number) => `${n} i korgen`,
  addUsual: (n: number) => `Lägg i det vanliga (${n})`,
  loadFailed: 'Kunde inte hämta varorna. Ladda om sidan.',
  noGoods: 'Inga varor',
  noGoodsHint: 'Be backoffice lägga upp varor.',
  dragQuantity: 'Dra upp eller ner för att ändra antalet',

  // Senaste beställningar
  recentOrders: 'Senaste beställningar',
  noRecentOrders: 'Inga beställningar än.',
  pending: 'Väntar',
  done: 'Klar',
  stopped: 'Ingen beställning',
  noOrderFrom: (vendor: string) => `Ingen ${vendor}-beställning`,
  unknown: 'Okänd',

  // "Ingen beställning" (påminnelsens text hänvisar till knappen med just de orden)
  noOrderButton: (vendor: string) => `Ingen beställning från ${vendor} i dag`,
  noOrderTitle: (vendor: string) => `Ingen beställning från ${vendor}`,
  noOrderAsk: (vendor: string, store: string) => `Meddela backoffice att **${store || 'butiken'}** inte beställer från ${vendor} i dag?`,
  noOrderConfirm: 'Ja, ingen beställning',
  noOrderSent: (vendor: string) => `Backoffice vet nu att ni inte beställer från ${vendor} i dag`,
  goodsRemoved: (vendors: string[]) => `Varorna från ${svList(vendors)} togs bort ur korgen.`,
  noOrderTold: (vendor: string) => `Ingen beställning från ${vendor} i dag. Backoffice vet om det.`,
  cancel: 'Avbryt',
  sendFailed: 'Kunde inte skicka. Försök igen.',

  // Korgen
  viewOrder: 'Visa beställning',
  clearCart: 'Töm korgen',
  yourOrder: 'Din beställning',
  note: 'Meddelande (valfritt)',
  notePlaceholder: 'Något särskilt vi ska veta?',
  checkAgain: 'Kolla en extra gång',
  forgotten: (product: string) => `Glömt **${product}**?`,
  partOf: (n: number, total: number, vendor: string) => `Med i ${n} av ${total} ${vendor}-beställningar`,
  oddQuantity: (product: string, amount: string, usual: number) => `**${product}**: ${amount}, brukar vara ${usual}`,
  changeTo: (n: number) => `Ändra till ${n}`,
  submit: 'Skicka beställning',
  submitAnyway: 'Skicka ändå',
  submitting: 'Skickar…',
  submittedTitle: 'Beställningen är skickad',
  submitted: 'Skickat!',
  submittedNote: 'Backoffice har fått beställningen.',
  submitFailed: (reason: string) => `Kunde inte skicka beställningen: ${reason}`,

  // Påminnelser i mobilen
  remindersOn: (name: string) => `Påminnelser är på för ${name} i den här mobilen.`,
  remindersOff: 'Påminnelserna är avstängda',
  turnOff: 'Stäng av',
  turnOn: 'Slå på',
  notNow: 'Inte nu',
  howTo: 'Så gör du',
  remindersTitle: 'Få påminnelser i mobilen',
  remindersDenied: 'Notiser är blockerade. Tillåt notiser för Staff Orders i telefonens inställningar och ladda om sidan.',
  remindersOther: (name: string) => `Mobilen får påminnelser för någon annan. Tryck "Slå på" för att få dem som ${name} i stället.`,
  remindersNote: 'Du får en notis när det är dags att beställa och något saknas.',
  remindersDone: 'Klart! Du får en notis när det är dags att beställa.',
  remindersFailed: 'Kunde inte slå på påminnelser',
  iphoneTitle: 'Påminnelser på iPhone',
  iphoneIntro: 'iPhone skickar bara notiser till appar på hemskärmen. Gör så här en gång:',
  iphoneShare: 'Tryck på **Dela** (rutan med pilen) längst ner i Safari.',
  iphoneAdd: 'Välj **Lägg till på hemskärmen** och tryck **Lägg till**.',
  iphoneOpen: 'Öppna **Staff Orders** från hemskärmen, välj butik och ditt namn och tryck **Slå på**.',
  ok: 'Okej',
}

export type StaffText = typeof sv

const vi: StaffText = {
  locale: 'vi-VN',

  subtitle: 'Đặt hàng nội bộ',
  language: 'Ngôn ngữ',
  pickStore: 'Chọn cửa hàng',
  changeStore: 'Đổi cửa hàng',
  changeName: 'Chọn tên khác',
  whoAreYou: 'Bạn là ai?',
  noStaff: 'Cửa hàng này chưa có nhân viên nào.',
  startWithStore: 'Chọn cửa hàng để bắt đầu',
  startWithName: 'Chọn tên của bạn để tiếp tục',
  close: 'Đóng',

  alarm: 'Đến giờ đặt hàng',
  alarmSkip: 'Hôm nay không đặt',
  alarmOrder: 'Đặt hàng ngay',
  reminderMissing: vendors => `Hôm nay chưa có đơn cho ${viList(vendors)}`,
  reminderInCart: 'Gợi ý đã có trong giỏ. Kiểm tra số lượng rồi gửi.',
  reminderAdd: 'Thêm những gì cần rồi gửi.',

  orderToday: 'Cần đặt hôm nay',
  aiSuggestion: 'Gợi ý AI',
  aiNote: 'Dự đoán từ các đơn trước. Hãy kiểm tra trước khi gửi.',
  isOrdered: vendors => `Đã đặt ${viList(vendors)}`,
  nothingToday: 'Hôm nay thường không đặt gì.',
  nothingMore: 'Hôm nay thường không đặt thêm gì.',
  missingSomething: 'Còn thiếu gì? Mở nhà cung cấp bên dưới.',
  goods: viGoods,
  notToday: 'không đặt hôm nay',
  showGoods: vendor => `Xem hàng của ${vendor}`,
  maybe: 'Có thể:',
  checkShelf: 'Kiểm tra trên kệ',
  lastTime: day => `lần cuối ${day}`,
  inStock: 'Còn',
  outOfStock: 'Hết',
  review: n => `Kiểm tra ${viGoods(n)}`,

  checkSuggestion: 'Kiểm tra gợi ý AI',
  moreFrom: vendor => `Hàng khác của ${vendor}`,
  allGoods: 'Tất cả hàng',
  otherVendors: 'Nhà cung cấp khác',
  noVendor: 'Khác',
  inCart: n => `${n} trong giỏ`,
  addUsual: n => `Thêm hàng thường đặt (${n})`,
  loadFailed: 'Không tải được danh sách hàng. Hãy tải lại trang.',
  noGoods: 'Không có hàng',
  noGoodsHint: 'Nhờ văn phòng thêm hàng.',
  dragQuantity: 'Kéo lên hoặc xuống để đổi số lượng',

  recentOrders: 'Đơn gần đây',
  noRecentOrders: 'Chưa có đơn nào.',
  pending: 'Đang chờ',
  done: 'Xong',
  stopped: 'Không đặt hàng',
  noOrderFrom: vendor => `Không đặt ${vendor}`,
  unknown: 'Không rõ',

  // Svenska orden står med: påminnelsen säger 'bấm "Ingen beställning"' även på vietnamesiska
  noOrderButton: vendor => `Hôm nay không đặt ${vendor} (Ingen beställning)`,
  noOrderTitle: vendor => `Không đặt hàng ${vendor}`,
  noOrderAsk: (vendor, store) => `Báo văn phòng rằng hôm nay **${store || 'cửa hàng'}** không đặt hàng ${vendor}?`,
  noOrderConfirm: 'Đúng, không đặt',
  noOrderSent: vendor => `Đã báo văn phòng: hôm nay không đặt ${vendor}`,
  goodsRemoved: vendors => `Đã bỏ hàng của ${viList(vendors)} khỏi giỏ.`,
  noOrderTold: vendor => `Hôm nay không đặt ${vendor}. Văn phòng đã biết.`,
  cancel: 'Hủy',
  sendFailed: 'Không gửi được. Hãy thử lại.',

  viewOrder: 'Xem đơn hàng',
  clearCart: 'Xóa giỏ hàng',
  yourOrder: 'Đơn hàng của bạn',
  note: 'Ghi chú (không bắt buộc)',
  notePlaceholder: 'Có gì đặc biệt cần báo không?',
  checkAgain: 'Kiểm tra lại',
  forgotten: product => `Quên **${product}**?`,
  partOf: (n, total, vendor) => `Có trong ${n}/${total} đơn ${vendor}`,
  oddQuantity: (product, amount, usual) => `**${product}**: ${amount}, thường là ${usual}`,
  changeTo: n => `Đổi thành ${n}`,
  submit: 'Gửi đơn hàng',
  submitAnyway: 'Vẫn gửi',
  submitting: 'Đang gửi…',
  submittedTitle: 'Đã gửi đơn hàng',
  submitted: 'Đã gửi!',
  submittedNote: 'Văn phòng đã nhận được đơn.',
  submitFailed: reason => `Không gửi được đơn hàng: ${reason}`,

  remindersOn: name => `Đã bật nhắc nhở cho ${name} trên điện thoại này.`,
  remindersOff: 'Đã tắt nhắc nhở',
  turnOff: 'Tắt',
  turnOn: 'Bật',
  notNow: 'Để sau',
  howTo: 'Cách làm',
  remindersTitle: 'Nhận nhắc nhở trên điện thoại',
  remindersDenied: 'Thông báo đang bị chặn. Hãy cho phép thông báo cho Staff Orders trong cài đặt điện thoại rồi tải lại trang.',
  remindersOther: name => `Điện thoại này đang nhận nhắc nhở cho người khác. Bấm "Bật" để nhận cho ${name}.`,
  remindersNote: 'Bạn sẽ nhận thông báo khi đến giờ đặt hàng mà còn thiếu đơn.',
  remindersDone: 'Xong! Bạn sẽ nhận thông báo khi đến giờ đặt hàng.',
  remindersFailed: 'Không bật được nhắc nhở',
  iphoneTitle: 'Nhắc nhở trên iPhone',
  iphoneIntro: 'iPhone chỉ gửi thông báo cho ứng dụng trên màn hình chính. Làm một lần như sau:',
  iphoneShare: 'Bấm **Chia sẻ** (ô vuông có mũi tên) ở cuối màn hình Safari.',
  iphoneAdd: 'Chọn **Thêm vào Màn hình chính** rồi bấm **Thêm**.',
  iphoneOpen: 'Mở **Staff Orders** từ màn hình chính, chọn cửa hàng và tên của bạn rồi bấm **Bật**.',
  ok: 'Đồng ý',
}

export const STAFF_TEXT: Record<StaffLanguage, StaffText> = { sv, vi }
