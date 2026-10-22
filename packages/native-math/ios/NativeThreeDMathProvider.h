#import <Foundation/Foundation.h>
#import <ReactCommon/RCTTurboModule.h>

NS_ASSUME_NONNULL_BEGIN

/// Registered through `codegenConfig.ios.modulesProvider` in apps/host/package.json:
///   "NativeThreeDMath": "NativeThreeDMathProvider"
@interface NativeThreeDMathProvider : NSObject <RCTModuleProvider>
@end

NS_ASSUME_NONNULL_END
