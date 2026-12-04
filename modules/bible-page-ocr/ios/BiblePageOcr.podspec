Pod::Spec.new do |s|
  s.name           = 'BiblePageOcr'
  s.version        = '0.1.0'
  s.summary        = 'On-device OCR for KOINO Bible pages'
  s.description    = 'Reads a photographed Bible page locally with Apple Vision.'
  s.author         = ''
  s.homepage       = 'https://koinolabs.com'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
