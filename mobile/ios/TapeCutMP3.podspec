Pod::Spec.new do |spec|
  spec.name = 'TapeCutMP3'
  spec.version = '0.1.0'
  spec.summary = 'TapeCut stereo MP3 encoder'
  spec.homepage = 'https://lame.sourceforge.io'
  spec.author = 'TapeCut'
  spec.license = { :type => 'LGPL', :text => 'The framework includes upstream LICENSE and COPYING.' }
  spec.source = { :path => '.' }
  spec.ios.deployment_target = '15.1'
  spec.vendored_frameworks = 'build/Encoder/TapeCutMP3.xcframework'
end
