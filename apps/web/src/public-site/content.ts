import type {Lang} from '../landing/i18n';

export const languages = ['en', 'bg'] as const;
export const androidReleaseUrl = 'https://github.com/AAVezirova22/Yazzy/releases/tag/android';
export const guideNames = ['obd2-adapter-guide', 'trip-and-fuel-tracking', 'vehicle-health'] as const;
export type GuideName = typeof guideNames[number];
export type PageName = 'home' | GuideName;

export function pagePath(lang: Lang, page: PageName = 'home') {
  const prefix = lang === 'bg' ? '/bg' : '';
  return page === 'home' ? prefix || '/' : `${prefix}/${page}`;
}

export const home = {
  en: {
    title: 'Yazzy | OBD-II Car Diagnostics & Trip Tracker',
    heading: 'OBD-II car diagnostics and trip tracking',
    description: 'Yazzy is a car app for read-only OBD-II diagnostics, trip and fuel tracking, and service history. Learn what it reads and find a Bluetooth LE adapter.',
    guides: 'Yazzy guides',
    questions: 'Questions about Yazzy',
    faq: [
      ['What is Yazzy?', 'Yazzy is a mobile and web app for vehicle health, trip and fuel tracking, and service history. The phone records supported readings through a Bluetooth Low Energy (BLE) OBD-II adapter. You can review uploaded data in your personal garage on the web.'],
      ['Do I need an OBD-II adapter to try Yazzy?', 'You can explore the app tour and use the adapter finder without a car or adapter. The browser also has a simulated fleet workspace that uses fictional vehicles and may require an access password. Recording live vehicle readings requires a compatible BLE OBD-II adapter and a native build of Yazzy.'],
      ['Can Yazzy clear the check engine light?', 'Yazzy uses read-only diagnostics. It can display supported stored and pending fault codes, check engine light status, and emissions readiness. It never clears codes, resets monitors, or sends commands that control the car.'],
      ['Can I use Yazzy on Android and iPhone?', 'Yazzy has native apps for Android and iPhone. The Android build is distributed as an APK for sideloading. iPhone use currently requires a development build. The web garage is where you can review uploaded records in a browser.'],
    ],
    missing: 'Page not found',
    missingText: 'This address does not match a Yazzy page.',
    backHome: 'Yazzy home',
    related: 'Related guides',
    finder: 'Check an adapter with the OBD Finder',
    tour: 'See the Yazzy app tour',
    android: 'Download Yazzy for Android (APK)',
  },
  bg: {
    title: 'Yazzy | OBD-II диагностика и дневник на пътуванията',
    heading: 'OBD-II диагностика и дневник на пътуванията',
    description: 'Yazzy е приложение за OBD-II диагностика само за четене, проследяване на пътувания и разход на гориво и сервизна история. Намерете Bluetooth LE адаптер.',
    guides: 'Ръководства за Yazzy',
    questions: 'Въпроси за Yazzy',
    faq: [
      ['Какво е Yazzy?', 'Yazzy е мобилно и уеб приложение за състоянието на автомобила, пътуванията, разхода на гориво и сервизната история. Телефонът записва наличните показания чрез OBD-II адаптер с Bluetooth Low Energy (BLE). Качените данни можете да разгледате в личния си гараж в уеб версията.'],
      ['Трябва ли ми OBD-II адаптер, за да пробвам Yazzy?', 'Можете да разгледате приложението и да използвате търсачката за адаптери без автомобил или адаптер. Уеб версията има и симулиран автопарк с измислени автомобили, който може да изисква парола. За запис на показания в реално време са нужни съвместим BLE OBD-II адаптер и нативна версия на Yazzy.'],
      ['Може ли Yazzy да изгаси лампата Check Engine?', 'Диагностиката в Yazzy е само за четене. Приложението показва наличните записани и чакащи кодове за грешки, състоянието на лампата Check Engine и готовността на системите за контрол на емисиите. То не изтрива кодове, не нулира мониторите и не управлява автомобила.'],
      ['Мога ли да използвам Yazzy на Android и iPhone?', 'Yazzy има нативни приложения за Android и iPhone. Версията за Android се разпространява като APK за ръчно инсталиране. За iPhone в момента е необходима версия за разработка. В уеб гаража можете да преглеждате качените записи през браузър.'],
    ],
    backHome: 'Начало на Yazzy',
    related: 'Свързани ръководства',
    finder: 'Проверете адаптер с OBD търсачката',
    tour: 'Разгледайте приложението Yazzy',
    android: 'Изтеглете Yazzy за Android (APK)',
  },
};

type Guide = {
  title: string;
  description: string;
  sections: {heading: string; text: string; points?: string[]}[];
};

export const guides: Record<Lang, Record<GuideName, Guide>> = {
  en: {
    'obd2-adapter-guide': {
      title: 'How to choose an OBD-II adapter for Yazzy',
      description: 'Choose a Bluetooth Low Energy OBD-II adapter that works with third-party apps. Check auto-sleep if you plan to leave the adapter plugged in.',
      sections: [
        {
          heading: 'What should I check before buying?',
          text: 'Read the listing for the exact model and wireless variant. Two adapters with the same product name can use different connections.',
          points: ['Look for Bluetooth Low Energy (BLE) in the specifications. Yazzy’s recorder uses BLE. It does not support Bluetooth Classic or Wi-Fi adapters.', 'Check whether the adapter supports third-party apps. A device locked to the manufacturer’s app may prevent Yazzy from connecting.', 'Look for documented automatic sleep after the car is off if you plan to leave the adapter connected. Check the manufacturer’s standby current and sleep behavior for that exact model.'],
        },
        {
          heading: 'Will it work with my car?',
          text: 'Check that your car supports OBD-II and verify the vehicle and adapter combination before depending on it. Available readings vary by car, engine, and adapter. Pair while parked and check that Yazzy can receive a supported reading such as engine speed.',
        },
        {
          heading: 'What does the Yazzy OBD Finder check?',
          text: 'Paste a product listing to check its claimed BLE support, automatic sleep, third-party app access, and price. The finder flags missing details and can show alternatives. If a listing is unavailable or leaves a specification out, confirm it with the seller or manufacturer.',
        },
      ],
    },
    'trip-and-fuel-tracking': {
      title: 'Track trips and fuel consumption with Yazzy',
      description: 'See how Yazzy records routes, distance, driving events, and fuel use, and how to interpret fuel estimates and gaps in a trip.',
      sections: [
        {
          heading: 'How does Yazzy record a trip?',
          text: 'The mobile recorder combines supported OBD-II readings with phone location when permission is granted. Once data is uploaded and processed, the trip history can show a route, duration, distance, and driving events such as hard braking. Route detail depends on the location data that was captured.',
        },
        {
          heading: 'How does Yazzy calculate fuel use?',
          text: 'When supported by the vehicle, Yazzy calculates fuel use from reported fuel rate or estimates it from available engine data. Each trip can report the calculation method and fuel coverage. Missing readings leave gaps, and a partial fuel total should be read alongside its coverage.',
          points: ['Trip fuel use describes fuel consumed during the recording.', 'A fill-up records fuel purchased, the total paid, and the odometer reading.', 'Trip cost depends on the available fuel estimate and price information.'],
        },
        {
          heading: 'Can I review trips on the web?',
          text: 'Sign in to your web garage to view uploaded trips with their distance, duration, fuel method, and recording gaps. You can also keep fuel purchases and service records alongside the vehicle’s trip history.',
        },
      ],
    },
    'vehicle-health': {
      title: 'Read check engine codes and vehicle health with Yazzy',
      description: 'Learn what Yazzy can read about the check engine light, stored and pending OBD-II codes, emissions readiness, and 12 V voltage.',
      sections: [
        {
          heading: 'What does Yazzy read from the car?',
          text: 'When the car and adapter provide the data, Yazzy can show check engine light status, stored and pending diagnostic trouble codes (DTCs), emissions readiness monitors, and 12 V voltage readings. Data support varies by vehicle.',
        },
        {
          heading: 'What can a fault code tell me?',
          text: 'A fault code points to a condition the vehicle detected or a system that needs checking. Diagnosing the cause requires more evidence. Yazzy keeps code history and shows the observations behind supported trends so you can share that context during an inspection.',
        },
        {
          heading: 'Can Yazzy clear codes or predict a breakdown?',
          text: 'The recorder reads data only. It never clears fault codes or changes vehicle settings. Yazzy can compare supported readings over time and surface persistent changes. A trend provides context for an inspection. Confirming a failed component requires a separate diagnosis.',
        },
        {
          heading: 'How do service records fit in?',
          text: 'Keep a record of what was done, when it happened, and the odometer reading. Service history makes it easier to compare vehicle observations before and after maintenance.',
        },
      ],
    },
  },
  bg: {
    'obd2-adapter-guide': {
      title: 'Как да изберете OBD-II адаптер за Yazzy',
      description: 'Изберете OBD-II адаптер с Bluetooth Low Energy и поддръжка на приложения на трети страни. Проверете дали заспива автоматично, ако ще остава включен.',
      sections: [
        {
          heading: 'Какво да проверя преди покупка?',
          text: 'Прочетете спецификациите на точния модел и безжичния му вариант. Два адаптера с едно и също име може да използват различни видове връзка.',
          points: ['Потърсете Bluetooth Low Energy (BLE) в спецификациите. Yazzy използва BLE и не поддържа адаптери с класически Bluetooth или Wi-Fi.', 'Проверете дали адаптерът работи с приложения на трети страни. Устройство, заключено към приложението на производителя, може да не се свърже с Yazzy.', 'Ако адаптерът ще остане включен, потърсете информация за автоматично заспиване след изключване на автомобила. Проверете консумацията в покой и условията за заспиване на точния модел.'],
        },
        {
          heading: 'Ще работи ли с моя автомобил?',
          text: 'Проверете дали автомобилът поддържа OBD-II и тествайте комбинацията с конкретния адаптер. Наличните показатели зависят от автомобила, двигателя и адаптера. Свържете се, докато автомобилът е паркиран, и проверете дали Yazzy получава показание като оборотите на двигателя.',
        },
        {
          heading: 'Какво проверява OBD търсачката на Yazzy?',
          text: 'Поставете линк към обявата, за да проверите посочените данни за BLE, автоматично заспиване, работа с други приложения и цена. Търсачката отбелязва липсващите данни и може да предложи алтернативи. Ако дадена характеристика липсва или обявата е недостъпна, попитайте продавача или производителя.',
        },
      ],
    },
    'trip-and-fuel-tracking': {
      title: 'Проследяване на пътувания и разход на гориво с Yazzy',
      description: 'Вижте как Yazzy записва маршрут, разстояние, събития при шофиране и разход на гориво и как да разчитате оценките и пропуските в записа.',
      sections: [
        {
          heading: 'Как Yazzy записва пътуване?',
          text: 'Мобилното приложение съчетава наличните OBD-II показания с местоположението от телефона, ако сте дали разрешение. След качване и обработка историята може да покаже маршрут, продължителност, разстояние и събития като рязко спиране. Подробността на маршрута зависи от записаните данни за местоположение.',
        },
        {
          heading: 'Как Yazzy изчислява разхода?',
          text: 'При налични данни Yazzy изчислява разхода от отчетения дебит на горивото или прави оценка по други данни от двигателя. Пътуването може да показва метода и каква част от записа има данни за гориво. При пропуски тълкувайте отчетения разход заедно с покритието на данните.',
          points: ['Разходът за пътуването се отнася до горивото, използвано през записа.', 'При зареждане можете да запишете купените литри, платената сума и километража.', 'Цената на пътуването зависи от наличната оценка на горивото и данните за цената.'],
        },
        {
          heading: 'Мога ли да видя пътуванията в браузър?',
          text: 'Влезте в уеб гаража, за да видите качените пътувания, разстоянието, времето, метода за гориво и пропуските в записа. Там можете да съхранявате и зарежданията и сервизната история на автомобила.',
        },
      ],
    },
    'vehicle-health': {
      title: 'Check Engine и OBD-II диагностика с Yazzy',
      description: 'Научете какво може да прочете Yazzy за лампата Check Engine, записаните и чакащите OBD-II кодове, готовността на системите за емисии и 12 V напрежението.',
      sections: [
        {
          heading: 'Какво чете Yazzy от автомобила?',
          text: 'Когато автомобилът и адаптерът предоставят тези данни, Yazzy показва състоянието на лампата Check Engine, записаните и чакащите диагностични кодове (DTC), готовността на системите за контрол на емисиите и показания за 12 V напрежение. Наличните данни зависят от автомобила.',
        },
        {
          heading: 'Какво означава кодът за грешка?',
          text: 'Кодът показва отчетено от автомобила състояние или система, която трябва да се провери. За установяване на причината са нужни допълнителни данни. Yazzy пази история на кодовете и показва наблюденията зад установените тенденции, които можете да споделите при преглед в сервиз.',
        },
        {
          heading: 'Може ли Yazzy да изтрие кодове или да предвиди повреда?',
          text: 'Приложението само чете данни. То не изтрива кодове и не променя настройки на автомобила. Yazzy сравнява наличните измервания във времето и показва трайни промени. Такава промяна е основание за проверка в сервиз. Установяването на повредена част и прогнозирането на авария са извън обхвата на приложението.',
        },
        {
          heading: 'За какво служи сервизната история?',
          text: 'Записвайте извършените дейности, датата и показанието на километража. Така по-лесно ще сравните наблюденията преди и след обслужването.',
        },
      ],
    },
  },
};
