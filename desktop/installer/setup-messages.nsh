; #595, #607: the sentences the setup says in a box, in both languages. They are the ones a person reads when something went wrong, or is handed the recovery
; code to write down, so they follow the language chosen at the start like every page does. Inserted from `customHeader` with the other strings, because
; `LANG_ENGLISH` and `LANG_ARABIC` exist only after the language files are loaded.
;
; A value inside a sentence is a variable, read when the box is shown: `$R0` the recovery code, `$0` the step that stopped, `$R8` the old copy's folder.
!macro SetupMessageStrings
  ; T029 (079 WP-06): the page that decides what this machine is. The wording says "computer" rather than "installation", because the person
  ; reading it is standing in front of a computer and has never used the word installation for anything.
  LangString JoinIntro ${LANG_ENGLISH} "This setup can install the computer that holds the clinic, or a computer that joins a clinic already installed on another computer on this network."
  LangString JoinIntro ${LANG_ARABIC} "يمكن لهذا التثبيت أن ينصّب الكمبيوتر الذي يحتضن العيادة، أو كمبيوترًا ينضم إلى عيادة مثبّتة بالفعل على كمبيوتر آخر في هذه الشبكة."

  LangString JoinHostOption ${LANG_ENGLISH} "This computer holds the clinic (the host)"
  LangString JoinHostOption ${LANG_ARABIC} "هذا الكمبيوتر يحتضن العيادة (الخادم)"

  LangString JoinWorkstationOption ${LANG_ENGLISH} "This computer joins a clinic on another computer"
  LangString JoinWorkstationOption ${LANG_ARABIC} "هذا الكمبيوتر ينضم إلى عيادة على كمبيوتر آخر"

  ; The sentence under the two answers, one for each. The host's ends where its address goes, and the page appends the address the build carries
  ; (`${CLINIC_ADDRESS}`): the address is not a question on the machine that holds the clinic, so the least the page can do is say what it will be.
  LangString JoinHostNote ${LANG_ENGLISH} "This computer holds the clinic. It needs no pairing code, and it answers at"
  LangString JoinHostNote ${LANG_ARABIC} "هذا الكمبيوتر يحتضن العيادة. لا يحتاج إلى رمز اقتران، ويستجيب على العنوان"

  LangString JoinWorkstationNote ${LANG_ENGLISH} "This computer joins a clinic on another computer. The next page asks for that clinic's address and for the pairing code its Owner reads off it."
  LangString JoinWorkstationNote ${LANG_ARABIC} "هذا الكمبيوتر ينضم إلى عيادة على كمبيوتر آخر. الصفحة التالية تطلب عنوان تلك العيادة ورمز الاقتران الذي يقرأه مالكها."

  ; The workstation's own page, which a machine that holds the clinic never sees.
  ; #1159: the join no longer requires the address typed to be the one the host names - it writes the hosts line that maps the clinic's name to
  ; the address that was typed. So the page asks for the address this machine reaches the host at, and the host's own name is one of the answers.
  LangString JoinDetailsIntro ${LANG_ENGLISH} "The address you reach the host at, and the pairing code its Owner read off the host's devices page."
  LangString JoinDetailsIntro ${LANG_ARABIC} "العنوان الذي تصل به إلى الخادم، ورمز الاقتران الذي قرأه المالك من صفحة الأجهزة على الخادم."

  LangString JoinAddressLabel ${LANG_ENGLISH} "The clinic's address"
  LangString JoinAddressLabel ${LANG_ARABIC} "عنوان العيادة"

  LangString JoinCodeLabel ${LANG_ENGLISH} "Pairing code"
  LangString JoinCodeLabel ${LANG_ARABIC} "رمز الاقتران"

  LangString JoinCodeNote ${LANG_ENGLISH} "The code is on the host's screen: its Owner opens the devices page and reads it out. It works once, and it lasts ten minutes."
  LangString JoinCodeNote ${LANG_ARABIC} "الرمز على شاشة الخادم: يفتح المالك صفحة الأجهزة ويقرأه. يعمل مرة واحدة، وصلاحيته عشر دقائق."

  LangString JoinAddressMissing ${LANG_ENGLISH} "Enter the clinic's address: the https address you reach the host at. The host's devices page shows it, and whoever set the host up knows it."
  LangString JoinAddressMissing ${LANG_ARABIC} "أدخل عنوان العيادة: عنوان https الذي تصل به إلى الخادم. تعرضه صفحة الأجهزة على الخادم، ومن أعدّ الخادم يعرفه."

  LangString JoinCodeMissing ${LANG_ENGLISH} "Enter the pairing code the Owner read off the host."
  LangString JoinCodeMissing ${LANG_ARABIC} "أدخل رمز الاقتران الذي قرأه المالك من الخادم."

  ; A box on the page rather than a refusal at the last step of the install, and it says what the address looks like instead of naming a rule: the
  ; person typing it is copying what the host's screen shows, and a sentence about schemes and paths would not tell them where to look.
  LangString JoinAddressBadShape ${LANG_ENGLISH} "That is not an address this computer can join a clinic at.$\r$\n$\r$\nIt has to start with https:// and be the clinic's address alone - no page after it, and no name and password before it. For example https://clinic.local, which is what the host's devices page shows."
  LangString JoinAddressBadShape ${LANG_ARABIC} "هذا ليس عنوانًا يمكن لهذا الكمبيوتر الانضمام إلى عيادة عليه.$\r$\n$\r$\nيجب أن يبدأ بـ https:// وأن يكون عنوان العيادة وحده - بلا صفحة بعده، وبلا اسم وكلمة مرور قبله. مثال: https://clinic.local، وهو ما تعرضه صفحة الأجهزة على الخادم."

  ; #741: the first thing the setup says when Windows did not give it an administrator's token. It names the exact action, because "run as administrator"
  ; is a thing to do to a file, not a setting, and a person who has just double-clicked the setup needs to be told which click to use instead.
  LangString MsgNeedAdministrator ${LANG_ENGLISH} "KelanCare is not installed yet, and it cannot be installed from this window: the setup installs Windows services and writes to C:\Program Files and C:\ProgramData, which only an administrator can do.$\r$\n$\r$\nClose this setup, then run it as administrator: right-click the setup file you downloaded and choose Run as administrator."
  LangString MsgNeedAdministrator ${LANG_ARABIC} "لم يُثبَّت KelanCare بعد، ولا يمكن تثبيته من هذه النافذة: التثبيت ينشئ خدمات Windows ويكتب في C:\Program Files وC:\ProgramData، ولا يفعل ذلك إلا مسؤول الجهاز.$\r$\n$\r$\nأغلق هذا التثبيت، ثم شغّله كمسؤول: انقر بزر الفأرة الأيمن على ملف التثبيت الذي نزّلته واختر «تشغيل كمسؤول»."

  LangString MsgRecoveryCode ${LANG_ENGLISH} "Write this down now. It is how this clinic's administrator password is reset if it is ever lost - and anyone who holds it can reset that password and sign in as the clinic's Owner.$\r$\n$\r$\n$R0$\r$\n$\r$\nThis setup does not put it on the clipboard: Windows keeps a clipboard history, and on a computer with clipboard sync on it would leave this machine too. It is in C:\ProgramData\Kelancare\Configuration\recovery-code.txt, which only administrators can read - open that file if you would rather copy it than write it down. If the code and that file are both lost, the way back in is a restore from backup.$\r$\n$\r$\n$ResetToolNote"
  LangString MsgRecoveryCode ${LANG_ARABIC} "اكتب هذا الآن. بهذا الرمز تُعاد تعيين كلمة مرور مدير العيادة إن فُقدت - ومن يحمله يستطيع إعادة تعيين تلك الكلمة والدخول بصفة مالك العيادة.$\r$\n$\r$\n$R0$\r$\n$\r$\nلا يضع هذا التثبيت الرمز في الحافظة: فويندوز يحتفظ بسجل للحافظة، وعلى جهاز فيه مزامنة الحافظة سيخرج الرمز من هذا الكمبيوتر أيضًا. وهو محفوظ في C:\ProgramData\Kelancare\Configuration\recovery-code.txt، ولا يقرأ هذا الملف إلا مسؤولو الجهاز - افتح هذا الملف إن كنت تفضّل نسخه بدل كتابته. وإن فُقد الرمز والملف معًا فالطريق الوحيد للعودة هو الاستعادة من نسخة احتياطية.$\r$\n$\r$\n$ResetToolNote"

  LangString MsgRecoveryCodeNotWritten ${LANG_ENGLISH} "KelanCare is installed and the clinic was created, but the recovery code could not be written.$\r$\n$\r$\nThat code is how the administrator password is reset if it is lost. Without it, the way back in is a restore from backup. The reason is in kelancare-setup-result.txt in your temporary folder - send it to us.$\r$\n$\r$\nRunning this setup again will try to write the code again."
  LangString MsgRecoveryCodeNotWritten ${LANG_ARABIC} "تم تثبيت KelanCare وإنشاء العيادة، لكن تعذّرت كتابة رمز الاسترداد.$\r$\n$\r$\nبهذا الرمز يُعاد تعيين كلمة مرور المدير إن فُقدت. وبدونه فالطريق الوحيد للعودة هو الاستعادة من نسخة احتياطية. السبب مكتوب في الملف kelancare-setup-result.txt في المجلد المؤقت لديك - أرسله إلينا.$\r$\n$\r$\nتشغيل هذا التثبيت مرة أخرى سيحاول كتابة الرمز من جديد."

  LangString MsgResetShortcut ${LANG_ENGLISH} "KelanCare is installed and the clinic was created, but the Start menu shortcut for resetting the administrator password could not be written.$\r$\n$\r$\nThe tool itself is there: open $ClinicHost\bin\reset-admin.cmd, which asks Windows for administrator rights when you run it. Write that path down with the recovery code.$\r$\n$\r$\nThe reason is in kelancare-setup-result.txt in your temporary folder."
  LangString MsgResetShortcut ${LANG_ARABIC} "تم تثبيت KelanCare وإنشاء العيادة، لكن تعذّر إنشاء اختصار أداة إعادة تعيين كلمة مرور المدير في قائمة ابدأ.$\r$\n$\r$\nالأداة نفسها موجودة: افتح $ClinicHost\bin\reset-admin.cmd، وسيطلب Windows صلاحيات المسؤول عند تشغيلها. اكتب هذا المسار مع رمز الاسترداد.$\r$\n$\r$\nالسبب مكتوب في الملف kelancare-setup-result.txt في المجلد المؤقت لديك."

  ; #674: shown instead of the shortcut box when the tool itself did not arrive. It names what is missing, because "the tool could not be copied" leaves
  ; the operator guessing whether the file they need is the one that is there.
  LangString MsgResetToolMissing ${LANG_ENGLISH} "KelanCare is installed and the clinic was created, but the password reset tool could not be copied onto this computer: $ResetToolMissing is missing from $ClinicHost\bin.$\r$\n$\r$\nNo Start menu shortcut was created either, because it would open a file that is not there. Until this is fixed, the way back in if the administrator password is lost is a restore from backup.$\r$\n$\r$\nRun this setup again, and if it says the same thing send us the file kelancare-setup-result.txt from your temporary folder."
  LangString MsgResetToolMissing ${LANG_ARABIC} "تم تثبيت KelanCare وإنشاء العيادة، لكن تعذّر نسخ أداة إعادة تعيين كلمة مرور المدير إلى هذا الكمبيوتر: $ResetToolMissing غير موجود في $ClinicHost\bin.$\r$\n$\r$\nولم يُنشأ اختصار في قائمة ابدأ أيضًا، لأنه سيفتح ملفًا غير موجود. وإلى أن يُصلح ذلك، فالطريق الوحيد للعودة إن فُقدت كلمة مرور المدير هو الاستعادة من نسخة احتياطية.$\r$\n$\r$\nشغّل هذا التثبيت مرة أخرى، وإن ظهرت الرسالة نفسها فأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك."

  LangString MsgNoClinicAnswers ${LANG_ENGLISH} "KelanCare is installed and running, but no clinic was created, because the setup did not receive the clinic's name and the Owner's sign-in.$\r$\n$\r$\nRun this setup again; it will ask for them. If it does not ask, send us this message and the file kelancare-setup-result.txt from your temporary folder."
  LangString MsgNoClinicAnswers ${LANG_ARABIC} "تم تثبيت KelanCare وهو يعمل، لكن لم تُنشأ أي عيادة، لأن التثبيت لم يستلم اسم العيادة وبيانات دخول المالك.$\r$\n$\r$\nشغّل هذا التثبيت مرة أخرى وسيطلبها منك. وإن لم يطلبها فأرسل إلينا هذه الرسالة والملف kelancare-setup-result.txt من المجلد المؤقت لديك."

  LangString MsgClinicTimedOut ${LANG_ENGLISH} "KelanCare is installed, but the clinic was not created: the step that creates it did not finish within five minutes.$\r$\n$\r$\nSend us the file kelancare-setup-result.txt from your temporary folder - it holds what that step was given and what it said."
  LangString MsgClinicTimedOut ${LANG_ARABIC} "تم تثبيت KelanCare، لكن لم تُنشأ العيادة: خطوة إنشائها لم تنتهِ خلال خمس دقائق.$\r$\n$\r$\nأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك - ففيه ما أُعطي لهذه الخطوة وما أجابت به."

  LangString MsgClinicFilesMissing ${LANG_ENGLISH} "KelanCare is installed, but the clinic itself was not created: the files the setup needs to create it are missing.$\r$\n$\r$\nSend us the file kelancare-setup-result.txt from your temporary folder, and the log named kelancare-setup.log beside it."
  LangString MsgClinicFilesMissing ${LANG_ARABIC} "تم تثبيت KelanCare، لكن لم تُنشأ العيادة نفسها: الملفات التي يحتاجها التثبيت لإنشائها غير موجودة.$\r$\n$\r$\nأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك، ومعه السجل kelancare-setup.log الموجود بجانبه."

  LangString MsgClinicNotCreated ${LANG_ENGLISH} "KelanCare is installed, but the clinic was not created.$\r$\n$\r$\nThe usual reason is the password: it needs at least 8 characters with a capital letter, a small letter and a digit, and it cannot be one everybody knows.$\r$\n$\r$\nRun this setup again and choose another password. The reason the setup was given is in kelancare-setup-result.txt in your temporary folder."
  LangString MsgClinicNotCreated ${LANG_ARABIC} "تم تثبيت KelanCare، لكن لم تُنشأ العيادة.$\r$\n$\r$\nالسبب المعتاد هو كلمة المرور: تحتاج 8 أحرف على الأقل، بحرف كبير وحرف صغير ورقم، وألا تكون من الكلمات الشائعة المعروفة.$\r$\n$\r$\nشغّل هذا التثبيت مرة أخرى واختر كلمة مرور أخرى. السبب الذي وصل إلى التثبيت مكتوب في الملف kelancare-setup-result.txt في المجلد المؤقت لديك."

  LangString MsgPayloadDamaged ${LANG_ENGLISH} "KelanCare is installed, but the clinic could not be started.$\r$\n$\r$\nThe setup found that a file it carries is missing or incomplete, before it changed anything on this machine. That is a fault in the file you downloaded, not in your computer.$\r$\n$\r$\nDownload the setup again. If it says the same thing, send us this message with the file kelancare-setup-result.txt from your temporary folder ($TEMP), and the log named kelancare-setup.log beside it."
  LangString MsgPayloadDamaged ${LANG_ARABIC} "تم تثبيت KelanCare، لكن تعذّر تشغيل العيادة.$\r$\n$\r$\nوجد التثبيت أن ملفًا مما يحمله ناقص أو غير مكتمل، قبل أن يغيّر أي شيء على هذا الجهاز. الخلل في الملف الذي نزّلته، لا في جهازك.$\r$\n$\r$\nنزّل التثبيت مرة أخرى. وإن ظهرت الرسالة نفسها فأرسلها إلينا مع الملف kelancare-setup-result.txt من المجلد المؤقت لديك ($TEMP)، ومعه السجل kelancare-setup.log الموجود بجانبه."


  LangString MsgInstallerBlocked ${LANG_ENGLISH} "KelanCare is installed, but the clinic could not be started.$\r$\n$\r$\nThe setup could not run the program that installs it - Windows did not let it start. Nothing on this machine was changed.$\r$\n$\r$\nRestart the computer and run the setup again. If it says the same thing, send us this message."
  LangString MsgInstallerBlocked ${LANG_ARABIC} "تم تثبيت KelanCare، لكن تعذّر تشغيل العيادة.$\r$\n$\r$\nلم يستطع التثبيت تشغيل البرنامج الذي يثبّت العيادة - لم يسمح له Windows بالبدء. لم يتغيّر أي شيء على هذا الجهاز.$\r$\n$\r$\nأعد تشغيل الكمبيوتر ثم شغّل التثبيت مرة أخرى. وإن ظهرت الرسالة نفسها فأرسلها إلينا."

  LangString MsgStoppedAtStep ${LANG_ENGLISH} "KelanCare is installed, but the clinic itself did not start.$\r$\n$\r$\nThe setup stopped at step $0 of 9. Nothing you did caused it and nothing is lost - the same setup can be run again once the cause is fixed.$\r$\n$\r$\nThere is a log in your temporary folder ($TEMP) named native-stack-*.log. Send it to us and we will tell you what to do next."
  LangString MsgStoppedAtStep ${LANG_ARABIC} "تم تثبيت KelanCare، لكن العيادة نفسها لم تبدأ.$\r$\n$\r$\nتوقف التثبيت عند الخطوة $0 من 9. لم تتسبب أنت في ذلك ولم يضِع شيء - يمكن تشغيل التثبيت نفسه مرة أخرى بعد إصلاح السبب.$\r$\n$\r$\nيوجد سجل في المجلد المؤقت لديك ($TEMP) باسم native-stack-*.log. أرسله إلينا وسنخبرك بالخطوة التالية."

  ; #749: the fourth service, and the one a clinic cannot see for itself. Both sentences say what is not happening, because "the installation
  ; finished" and "your clinic is backed up" are two different claims and this is the step where they part.
  LangString MsgBackupServiceFailed ${LANG_ENGLISH} "KelanCare is installed and the clinic is running, but its backup service did not install.$\r$\n$\r$\nNothing is being backed up on this computer until it does. The clinic works, and its data is not affected by this step failing.$\r$\n$\r$\nSend us the file kelancare-setup-result.txt from your temporary folder - it names the step that stopped. Running this setup again retries this step and keeps the clinic and its data."
  LangString MsgBackupServiceFailed ${LANG_ARABIC} "تم تثبيت KelanCare والعيادة تعمل، لكن خدمة النسخ الاحتياطي لم تُثبَّت.$\r$\n$\r$\nلا توجد نسخة احتياطية على هذا الكمبيوتر إلى أن تُثبَّت. العيادة تعمل، وبياناتها لم تتأثر بفشل هذه الخطوة.$\r$\n$\r$\nأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك - فهو يسمّي الخطوة التي توقفت. وتشغيل هذا التثبيت مرة أخرى يعيد هذه الخطوة ويحفظ العيادة وبياناتها."

  LangString MsgBackupKeyFailed ${LANG_ENGLISH} "KelanCare is installed and the clinic is running, but the key that encrypts the backups could not be created on the media you chose.$\r$\n$\r$\nUntil it exists, a backup has nothing to encrypt to, so none will be made. Nothing on this computer is damaged and the clinic works normally.$\r$\n$\r$\nPlug the key media in, then run this setup again. If it says the same thing, send us the file kelancare-setup-result.txt from your temporary folder."
  LangString MsgBackupKeyFailed ${LANG_ARABIC} "تم تثبيت KelanCare والعيادة تعمل، لكن المفتاح الذي تُشفَّر به النسخ الاحتياطية لم يُنشأ على الوسيط الذي اخترته.$\r$\n$\r$\nوإلى أن يوجد هذا المفتاح فلا شيء تشفّر إليه النسخة، ولذلك لن تُنشأ أي نسخة. لا شيء تالف على هذا الكمبيوتر والعيادة تعمل بشكل طبيعي.$\r$\n$\r$\nوصّل وسيط المفتاح ثم شغّل هذا التثبيت مرة أخرى. وإن ظهرت الرسالة نفسها فأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك."

  ; 079: the clinic that serves and signs in and still cannot do the two things a host is for. Both sentences say that the clinic works and that
  ; the installation stopped on purpose, because a person reading "it is installed" and "it cannot pair a computer" needs to know which is the accident.
  LangString MsgClinicStale ${LANG_ENGLISH} "KelanCare is installed and the clinic is running, but it is still using the settings it had before this installation finished. In that state it cannot pair a second computer and it does not know that its backup service is installed, even though both are on this computer.$\r$\n$\r$\nThe clinic works and its data is safe. Open an administrator PowerShell and run these two lines, then open the clinic again:$\r$\n$\r$\n  Restart-Service clinic-api -Force$\r$\n  Restart-Service clinic-worker -Force$\r$\n$\r$\nIf the same message appears again, send us the file kelancare-setup-result.txt from your temporary folder."
  LangString MsgClinicStale ${LANG_ARABIC} "تم تثبيت KelanCare والعيادة تعمل، لكنها ما زالت تستخدم الإعدادات التي كانت لديها قبل انتهاء هذا التثبيت. وفي هذه الحالة لا تستطيع اقتران كمبيوتر ثانٍ، ولا تعرف أن خدمة النسخ الاحتياطي مثبّتة، مع أن الاثنين موجودان على هذا الكمبيوتر.$\r$\n$\r$\nالعيادة تعمل وبياناتها سليمة. افتح PowerShell كمسؤول ونفّذ السطرين التاليين، ثم افتح العيادة من جديد:$\r$\n$\r$\n  Restart-Service clinic-api -Force$\r$\n  Restart-Service clinic-worker -Force$\r$\n$\r$\nوإن ظهرت الرسالة نفسها مرة أخرى فأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك."

  LangString MsgClinicNotReady ${LANG_ENGLISH} "KelanCare is installed and the clinic is running, but it could not answer the two questions this setup asks every host: whether it can pair another computer, and whether it knows that its backup service is installed.$\r$\n$\r$\nThe setup stopped there on purpose. A clinic that signs in and cannot register a second computer or take a backup is worse than one that says it is not ready, because nothing would ever tell you. The clinic works and its data is safe.$\r$\n$\r$\nSend us the file kelancare-setup-result.txt from your temporary folder: it names which of the two did not answer, and what the clinic said. Running this setup again keeps the clinic and its data."
  LangString MsgClinicNotReady ${LANG_ARABIC} "تم تثبيت KelanCare والعيادة تعمل، لكنها لم تُجب عن السؤالين اللذين يسألهما هذا التثبيت لكل خادم: هل تستطيع اقتران كمبيوتر آخر، وهل تعرف أن خدمة النسخ الاحتياطي مثبّتة.$\r$\n$\r$\nتوقف التثبيت عند هذا الحد عن قصد. فعيادة تدخل إليها ولا تستطيع تسجيل كمبيوتر ثانٍ ولا أخذ نسخة احتياطية أسوأ من عيادة تقول إنها غير جاهزة، لأن شيئًا لن ينبهك. العيادة تعمل وبياناتها سليمة.$\r$\n$\r$\nأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك: فيه أي السؤالين لم يُجب، وما قالته العيادة. وتشغيل هذا التثبيت مرة أخرى يحفظ العيادة وبياناتها."

  LangString MsgRecordNotWritten ${LANG_ENGLISH} "KelanCare is installed and working, but the setup could not write its record of what your clinic is called.$\r$\n$\r$\nWhat this means: the clinic's name, its Arabic name, its country and the Owner's e-mail are not written down on this computer, so an update will refuse to install until the record exists.$\r$\n$\r$\nWhat to do: run this setup again when it is convenient. It keeps the clinic and its data and writes the record. If it says the same thing, send us the file kelancare-setup-result.txt from your temporary folder."
  LangString MsgRecordNotWritten ${LANG_ARABIC} "تم تثبيت KelanCare وهو يعمل، لكن تعذّر على التثبيت كتابة سجل بيانات عيادتك.$\r$\n$\r$\nمعنى ذلك: اسم العيادة واسمها بالعربية وبلدها والبريد الإلكتروني للمالك غير مسجلة على هذا الجهاز، ولذلك لن يُثبَّت أي تحديث حتى يوجد هذا السجل.$\r$\n$\r$\nالمطلوب: شغّل هذا التثبيت مرة أخرى في وقت يناسبك، وتبقى العيادة وبياناتها كما هي، ويُكتب السجل. وإن ظهرت الرسالة نفسها فأرسل إلينا الملف kelancare-setup-result.txt من المجلد المؤقت لديك."

  ; The last thing an uninstall says: what it was asked to remove and could not. A half-removed installation is reported rather than left to be found later.
  LangString MsgUninstallLeftBehind ${LANG_ENGLISH} "KelanCare was uninstalled, and these were asked for and are still on this machine:$\r$\n$\r$\n$R4$\r$\n$\r$\nEach one failed for its own reason - most often a file a running program still holds. Restart the computer, then run the uninstall again. The list is also in kelancare-uninstall-result.txt in your temporary folder."
  LangString MsgUninstallLeftBehind ${LANG_ARABIC} "تمت إزالة KelanCare، وبقيت على هذا الجهاز أشياء طُلب حذفها:$\r$\n$\r$\n$R4$\r$\n$\r$\nكل واحد منها فشل لسببه - وفي الغالب ملف ما زال برنامج قيد التشغيل يحتفظ به. أعد تشغيل الكمبيوتر ثم شغّل أداة الإزالة مرة أخرى. والقائمة موجودة أيضًا في الملف kelancare-uninstall-result.txt في المجلد المؤقت لديك."

  LangString MsgOldCopyUninstall ${LANG_ENGLISH} "KelanCare could not remove the older copy of the program from this computer: Windows would not delete a file in $R8, which almost always means something from that copy was still running.$\r$\n$\r$\nNothing else was changed, and the clinic's data is untouched.$\r$\n$\r$\nRestart the computer, then run this uninstall again."
  LangString MsgOldCopyUninstall ${LANG_ARABIC} "تعذّر على KelanCare إزالة النسخة الأقدم من البرنامج من هذا الجهاز: لم يسمح Windows بحذف ملف في $R8، ومعنى ذلك في الغالب أن جزءًا من تلك النسخة ما زال يعمل.$\r$\n$\r$\nلم يتغيّر أي شيء آخر، وبيانات العيادة لم تُمس.$\r$\n$\r$\nأعد تشغيل الكمبيوتر، ثم شغّل أداة الإزالة هذه مرة أخرى."


  LangString MsgServiceStopFailed ${LANG_ENGLISH} "Windows did not confirm that service $R8 stopped. KelanCare stopped this step before removing a service or program files. Check the service state in Windows Services, then try again."
  LangString MsgServiceStopFailed ${LANG_ARABIC} "لم يؤكد Windows توقف الخدمة $R8. أوقف KelanCare هذه الخطوة قبل إزالة أي خدمة أو ملفات للبرنامج. تحقّق من حالة الخدمة في نافذة خدمات Windows، ثم حاول مرة أخرى."

  LangString MsgOldCopySetup ${LANG_ENGLISH} "KelanCare could not remove the older copy of the program from this computer: Windows would not delete a file in $R8, which almost always means something from that copy was still running.$\r$\n$\r$\nNothing else was changed, and the clinic's data is untouched.$\r$\n$\r$\nRestart the computer, then run this setup again. It finishes the removal first, before it writes anything."
  LangString MsgOldCopySetup ${LANG_ARABIC} "تعذّر على KelanCare متابعة التثبيت لأن نسخة أقدم من البرنامج ما زالت على هذا الجهاز ولم يسمح Windows بإزالتها: لم يستطع حذف ملف في $R8، وغالبًا ذلك يعني أن جزءًا من تلك النسخة ما زال يعمل.$\r$\n$\r$\nلم يتغيّر أي شيء آخر، وبيانات العيادة لم تُمس.$\r$\n$\r$\nأعد تشغيل الكمبيوتر، ثم شغّل هذا التثبيت مرة أخرى. سيُكمل الإزالة قبل أن يكتب أي شيء."
!macroend
