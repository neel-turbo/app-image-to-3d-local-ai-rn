#import "NativeThreeDMathProvider.h"

#import <ReactCommon/CallInvoker.h>
#import <ReactCommon/TurboModule.h>

#import "../cpp/module/NativeThreeDMath.h"

@implementation NativeThreeDMathProvider

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeThreeDMath>(params.jsInvoker);
}

@end
