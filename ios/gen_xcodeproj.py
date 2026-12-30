#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 ios/Jingting2027.xcodeproj（project.pbxproj + 共享 scheme）。

为什么用脚本生成：本机是 Windows，没有 Xcode 可以创建工程；这里用确定性的 UUID（md5 派生）
拼出标准 objectVersion 56 的 pbxproj，任何 macOS / Xcode 14+（或 macOS runner 上的 xcodebuild）都能直接打开构建。

用法：
    python ios/gen_xcodeproj.py          # 重新生成工程文件
    python ios/gen_xcodeproj.py --check  # 只校验现有工程文件（引用、ID、括号配平）

工程内容：
    Sources  : AppDelegate.swift SceneDelegate.swift PlayerViewController.swift Bridge.swift
               AudioEngine.swift PlaybackCoordinator.swift Library.swift
    Resources: Assets.xcassets、www（文件夹引用，整目录拷进 .app/www）
"""
import hashlib
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PROJ_DIR = os.path.join(HERE, "Jingting2027.xcodeproj")
PBXPROJ = os.path.join(PROJ_DIR, "project.pbxproj")
SCHEME_DIR = os.path.join(PROJ_DIR, "xcshareddata", "xcschemes")
SCHEME = os.path.join(SCHEME_DIR, "Jingting2027.xcscheme")

PROJECT_NAME = "Jingting2027"
TARGET_NAME = "Jingting2027"
BUNDLE_ID = "com.jingting.player2027"
DEPLOYMENT_TARGET = "15.0"
SWIFT_FILES = [
    "AppDelegate.swift",
    "SceneDelegate.swift",
    "PlayerViewController.swift",
    "Bridge.swift",
    "AudioEngine.swift",
    "PlaybackCoordinator.swift",
    "Library.swift",
]


def uid(key):
    return hashlib.md5(("jt2027:" + key).encode("utf-8")).hexdigest()[:24].upper()


def ref(key):
    return "{} /* {} */".format(uid(key), key.split(":", 1)[-1])


def build_pbxproj():
    out = []
    w = out.append

    swift_ref = {name: uid("fileref:" + name) for name in SWIFT_FILES}
    swift_bf = {name: uid("buildfile:" + name) for name in SWIFT_FILES}
    info_ref = uid("fileref:Info.plist")
    assets_ref = uid("fileref:Assets.xcassets")
    assets_bf = uid("buildfile:Assets.xcassets")
    www_ref = uid("fileref:www")
    www_bf = uid("buildfile:www")
    app_ref = uid("fileref:Jingting2027.app")
    group_root = uid("group:main")
    group_app = uid("group:Jingting2027")
    group_products = uid("group:Products")
    target = uid("target:Jingting2027")
    project = uid("project:root")
    phase_sources = uid("phase:Sources")
    phase_frameworks = uid("phase:Frameworks")
    phase_resources = uid("phase:Resources")
    cfg_proj_debug = uid("config:project:Debug")
    cfg_proj_release = uid("config:project:Release")
    cfg_tgt_debug = uid("config:target:Debug")
    cfg_tgt_release = uid("config:target:Release")
    list_proj = uid("configlist:project")
    list_tgt = uid("configlist:target")

    w("// !$*UTF8*$!")
    w("{")
    w("\tarchiveVersion = 1;")
    w("\tclasses = {")
    w("\t};")
    w("\tobjectVersion = 56;")
    w("\tobjects = {")
    w("")

    # ---- PBXBuildFile
    w("/* Begin PBXBuildFile section */")
    for name in SWIFT_FILES:
        w("\t\t{bf} /* {name} in Sources */ = {{isa = PBXBuildFile; fileRef = {fr} /* {name} */; }};".format(
            bf=swift_bf[name], fr=swift_ref[name], name=name))
    w("\t\t{bf} /* Assets.xcassets in Resources */ = {{isa = PBXBuildFile; fileRef = {fr} /* Assets.xcassets */; }};".format(
        bf=assets_bf, fr=assets_ref))
    w("\t\t{bf} /* www in Resources */ = {{isa = PBXBuildFile; fileRef = {fr} /* www */; }};".format(
        bf=www_bf, fr=www_ref))
    w("/* End PBXBuildFile section */")
    w("")

    # ---- PBXFileReference
    w("/* Begin PBXFileReference section */")
    w("\t\t{id} /* Jingting2027.app */ = {{isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Jingting2027.app; sourceTree = BUILT_PRODUCTS_DIR; }};".format(id=app_ref))
    w("\t\t{id} /* Info.plist */ = {{isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = Info.plist; sourceTree = \"<group>\"; }};".format(id=info_ref))
    w("\t\t{id} /* Assets.xcassets */ = {{isa = PBXFileReference; lastKnownFileType = folder.assetcatalog; path = Assets.xcassets; sourceTree = \"<group>\"; }};".format(id=assets_ref))
    w("\t\t{id} /* www */ = {{isa = PBXFileReference; lastKnownFileType = folder; path = www; sourceTree = \"<group>\"; }};".format(id=www_ref))
    for name in SWIFT_FILES:
        w("\t\t{id} /* {name} */ = {{isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = {name}; sourceTree = \"<group>\"; }};".format(id=swift_ref[name], name=name))
    w("/* End PBXFileReference section */")
    w("")

    # ---- PBXFrameworksBuildPhase
    w("/* Begin PBXFrameworksBuildPhase section */")
    w("\t\t{id} /* Frameworks */ = {{".format(id=phase_frameworks))
    w("\t\t\tisa = PBXFrameworksBuildPhase;")
    w("\t\t\tbuildActionMask = 2147483647;")
    w("\t\t\tfiles = (")
    w("\t\t\t);")
    w("\t\t\trunOnlyForDeploymentPostprocessing = 0;")
    w("\t\t};")
    w("/* End PBXFrameworksBuildPhase section */")
    w("")

    # ---- PBXGroup
    w("/* Begin PBXGroup section */")
    w("\t\t{id} = {{".format(id=group_root))
    w("\t\t\tisa = PBXGroup;")
    w("\t\t\tchildren = (")
    w("\t\t\t\t{app} /* Jingting2027 */,".format(app=group_app))
    w("\t\t\t\t{prod} /* Products */,".format(prod=group_products))
    w("\t\t\t);")
    w("\t\t\tsourceTree = \"<group>\";")
    w("\t\t};")
    w("\t\t{id} /* Jingting2027 */ = {{".format(id=group_app))
    w("\t\t\tisa = PBXGroup;")
    w("\t\t\tchildren = (")
    for name in SWIFT_FILES:
        w("\t\t\t\t{id} /* {name} */,".format(id=swift_ref[name], name=name))
    w("\t\t\t\t{id} /* Assets.xcassets */,".format(id=assets_ref))
    w("\t\t\t\t{id} /* www */,".format(id=www_ref))
    w("\t\t\t\t{id} /* Info.plist */,".format(id=info_ref))
    w("\t\t\t);")
    w("\t\t\tpath = Jingting2027;")
    w("\t\t\tsourceTree = \"<group>\";")
    w("\t\t};")
    w("\t\t{id} /* Products */ = {{".format(id=group_products))
    w("\t\t\tisa = PBXGroup;")
    w("\t\t\tchildren = (")
    w("\t\t\t\t{id} /* Jingting2027.app */,".format(id=app_ref))
    w("\t\t\t);")
    w("\t\t\tname = Products;")
    w("\t\t\tsourceTree = \"<group>\";")
    w("\t\t};")
    w("/* End PBXGroup section */")
    w("")

    # ---- PBXNativeTarget
    w("/* Begin PBXNativeTarget section */")
    w("\t\t{id} /* Jingting2027 */ = {{".format(id=target))
    w("\t\t\tisa = PBXNativeTarget;")
    w("\t\t\tbuildConfigurationList = {id} /* Build configuration list for PBXNativeTarget \"Jingting2027\" */;".format(id=list_tgt))
    w("\t\t\tbuildPhases = (")
    w("\t\t\t\t{id} /* Sources */,".format(id=phase_sources))
    w("\t\t\t\t{id} /* Frameworks */,".format(id=phase_frameworks))
    w("\t\t\t\t{id} /* Resources */,".format(id=phase_resources))
    w("\t\t\t);")
    w("\t\t\tbuildRules = (")
    w("\t\t\t);")
    w("\t\t\tdependencies = (")
    w("\t\t\t);")
    w("\t\t\tname = Jingting2027;")
    w("\t\t\tproductName = Jingting2027;")
    w("\t\t\tproductReference = {id} /* Jingting2027.app */;".format(id=app_ref))
    w("\t\t\tproductType = \"com.apple.product-type.application\";")
    w("\t\t};")
    w("/* End PBXNativeTarget section */")
    w("")

    # ---- PBXProject
    w("/* Begin PBXProject section */")
    w("\t\t{id} /* Project object */ = {{".format(id=project))
    w("\t\t\tisa = PBXProject;")
    w("\t\t\tattributes = {")
    w("\t\t\t\tBuildIndependentTargetsInParallel = 1;")
    w("\t\t\t\tLastSwiftUpdateCheck = 1500;")
    w("\t\t\t\tLastUpgradeCheck = 1500;")
    w("\t\t\t\tTargetAttributes = {")
    w("\t\t\t\t\t{id} = {{".format(id=target))
    w("\t\t\t\t\t\tCreatedOnToolsVersion = 15.0;")
    w("\t\t\t\t\t};")
    w("\t\t\t\t};")
    w("\t\t\t};")
    w("\t\t\tbuildConfigurationList = {id} /* Build configuration list for PBXProject \"Jingting2027\" */;".format(id=list_proj))
    w("\t\t\tcompatibilityVersion = \"Xcode 14.0\";")
    w("\t\t\tdevelopmentRegion = en;")
    w("\t\t\thasScannedForEncodings = 0;")
    w("\t\t\tknownRegions = (")
    w("\t\t\t\ten,")
    w("\t\t\t\tBase,")
    w("\t\t\t\t\"zh-Hans\",")
    w("\t\t\t);")
    w("\t\t\tmainGroup = {id};".format(id=group_root))
    w("\t\t\tproductRefGroup = {id} /* Products */;".format(id=group_products))
    w("\t\t\tprojectDirPath = \"\";")
    w("\t\t\tprojectRoot = \"\";")
    w("\t\t\ttargets = (")
    w("\t\t\t\t{id} /* Jingting2027 */,".format(id=target))
    w("\t\t\t);")
    w("\t\t};")
    w("/* End PBXProject section */")
    w("")

    # ---- PBXResourcesBuildPhase
    w("/* Begin PBXResourcesBuildPhase section */")
    w("\t\t{id} /* Resources */ = {{".format(id=phase_resources))
    w("\t\t\tisa = PBXResourcesBuildPhase;")
    w("\t\t\tbuildActionMask = 2147483647;")
    w("\t\t\tfiles = (")
    w("\t\t\t\t{id} /* Assets.xcassets in Resources */,".format(id=assets_bf))
    w("\t\t\t\t{id} /* www in Resources */,".format(id=www_bf))
    w("\t\t\t);")
    w("\t\t\trunOnlyForDeploymentPostprocessing = 0;")
    w("\t\t};")
    w("/* End PBXResourcesBuildPhase section */")
    w("")

    # ---- PBXSourcesBuildPhase
    w("/* Begin PBXSourcesBuildPhase section */")
    w("\t\t{id} /* Sources */ = {{".format(id=phase_sources))
    w("\t\t\tisa = PBXSourcesBuildPhase;")
    w("\t\t\tbuildActionMask = 2147483647;")
    w("\t\t\tfiles = (")
    for name in SWIFT_FILES:
        w("\t\t\t\t{id} /* {name} in Sources */,".format(id=swift_bf[name], name=name))
    w("\t\t\t);")
    w("\t\t\trunOnlyForDeploymentPostprocessing = 0;")
    w("\t\t};")
    w("/* End PBXSourcesBuildPhase section */")
    w("")

    # ---- XCBuildConfiguration
    proj_common = [
        "ALWAYS_SEARCH_USER_PATHS = NO;",
        "CLANG_ANALYZER_NONNULL = YES;",
        "CLANG_ENABLE_MODULES = YES;",
        "CLANG_ENABLE_OBJC_ARC = YES;",
        "COPY_PHASE_STRIP = NO;",
        "ENABLE_STRICT_OBJC_MSGSEND = YES;",
        "GCC_C_LANGUAGE_STANDARD = gnu11;",
        "IPHONEOS_DEPLOYMENT_TARGET = {t};".format(t=DEPLOYMENT_TARGET),
        "SDKROOT = iphoneos;",
        "SWIFT_VERSION = 5.0;",
    ]
    proj_debug = [
        "DEBUG_INFORMATION_FORMAT = dwarf;",
        "ENABLE_TESTABILITY = YES;",
        "GCC_DYNAMIC_NO_PIC = NO;",
        "GCC_OPTIMIZATION_LEVEL = 0;",
        "GCC_PREPROCESSOR_DEFINITIONS = (",
        "\t\t\t\t\t\"DEBUG=1\",",
        "\t\t\t\t\t\"$(inherited)\",",
        "\t\t\t\t);",
        "MTL_ENABLE_DEBUG_INFO = INCLUDE_SOURCE;",
        "ONLY_ACTIVE_ARCH = YES;",
        "SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG;",
        "SWIFT_OPTIMIZATION_LEVEL = \"-Onone\";",
    ]
    proj_release = [
        "DEBUG_INFORMATION_FORMAT = \"dwarf-with-dsym\";",
        "ENABLE_NS_ASSERTIONS = NO;",
        "MTL_ENABLE_DEBUG_INFO = NO;",
        "SWIFT_COMPILATION_MODE = wholemodule;",
        "SWIFT_OPTIMIZATION_LEVEL = \"-O\";",
        "VALIDATE_PRODUCT = YES;",
    ]
    tgt_common = [
        "ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;",
        "ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME = AccentColor;",
        "CODE_SIGN_STYLE = Automatic;",
        "CURRENT_PROJECT_VERSION = 1;",
        "ENABLE_USER_SCRIPT_SANDBOXING = YES;",
        "GENERATE_INFOPLIST_FILE = NO;",
        "INFOPLIST_FILE = Jingting2027/Info.plist;",
        "IPHONEOS_DEPLOYMENT_TARGET = {t};".format(t=DEPLOYMENT_TARGET),
        "LD_RUNPATH_SEARCH_PATHS = (",
        "\t\t\t\t\t\"$(inherited)\",",
        "\t\t\t\t\t\"@executable_path/Frameworks\",",
        "\t\t\t\t);",
        "MARKETING_VERSION = 1.0.0;",
        "PRODUCT_BUNDLE_IDENTIFIER = {b};".format(b=BUNDLE_ID),
        "PRODUCT_NAME = \"$(TARGET_NAME)\";",
        "SUPPORTED_PLATFORMS = \"iphoneos iphonesimulator\";",
        "SUPPORTS_MACCATALYST = NO;",
        "SWIFT_EMIT_LOC_STRINGS = NO;",
        "TARGETED_DEVICE_FAMILY = 1;",
    ]

    def emit_config(cid, name, lines, comment):
        w("\t\t{id} /* {comment} */ = {{".format(id=cid, comment=comment))
        w("\t\t\tisa = XCBuildConfiguration;")
        w("\t\t\tbuildSettings = {")
        for line in lines:
            w("\t\t\t\t" + line)
        w("\t\t\t};")
        w("\t\t\tname = {n};".format(n=name))
        w("\t\t};")

    w("/* Begin XCBuildConfiguration section */")
    emit_config(cfg_proj_debug, "Debug", proj_common + proj_debug, "Debug")
    emit_config(cfg_proj_release, "Release", proj_common + proj_release, "Release")
    emit_config(cfg_tgt_debug, "Debug", tgt_common, "Debug")
    emit_config(cfg_tgt_release, "Release", tgt_common, "Release")
    w("/* End XCBuildConfiguration section */")
    w("")

    # ---- XCConfigurationList
    w("/* Begin XCConfigurationList section */")
    for cid, comment, dbg, rel in (
        (list_proj, 'Build configuration list for PBXProject "Jingting2027"', cfg_proj_debug, cfg_proj_release),
        (list_tgt, 'Build configuration list for PBXNativeTarget "Jingting2027"', cfg_tgt_debug, cfg_tgt_release),
    ):
        w("\t\t{id} /* {c} */ = {{".format(id=cid, c=comment))
        w("\t\t\tisa = XCConfigurationList;")
        w("\t\t\tbuildConfigurations = (")
        w("\t\t\t\t{id} /* Debug */,".format(id=dbg))
        w("\t\t\t\t{id} /* Release */,".format(id=rel))
        w("\t\t\t);")
        w("\t\t\tdefaultConfigurationIsVisible = 0;")
        w("\t\t\tdefaultConfigurationName = Release;")
        w("\t\t};")
    w("/* End XCConfigurationList section */")
    w("\t};")
    w("\trootObject = {id} /* Project object */;".format(id=project))
    w("}")
    w("")
    return "\n".join(out)


def build_scheme():
    target = uid("target:Jingting2027")
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1500"
   version = "1.7">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "{target}"
               BuildableName = "Jingting2027.app"
               BlueprintName = "Jingting2027"
               ReferencedContainer = "container:Jingting2027.xcodeproj">
            </BuildableReference>
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
      <Testables>
      </Testables>
   </TestAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "{target}"
            BuildableName = "Jingting2027.app"
            BlueprintName = "Jingting2027"
            ReferencedContainer = "container:Jingting2027.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "Release"
      shouldUseLaunchSchemeArgsEnv = "YES"
      savedToolIdentifier = ""
      useCustomWorkingDirectory = "NO"
      debugDocumentVersioning = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "{target}"
            BuildableName = "Jingting2027.app"
            BlueprintName = "Jingting2027"
            ReferencedContainer = "container:Jingting2027.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction
      buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
'''


def write_files():
    text = build_pbxproj()
    os.makedirs(PROJ_DIR, exist_ok=True)
    with open(PBXPROJ, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.makedirs(SCHEME_DIR, exist_ok=True)
    with open(SCHEME, "w", encoding="utf-8", newline="\n") as f:
        f.write(build_scheme())
    print("xcodeproj generated:")
    print("  " + PBXPROJ + " (" + str(len(text)) + " bytes)")
    print("  " + SCHEME)


def check():
    errors = []
    with open(PBXPROJ, "r", encoding="utf-8") as f:
        text = f.read()
    # 1) 括号/花括号配平（忽略注释与字符串）
    stripped = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    stripped = re.sub(r"\"(?:[^\"\\\\]|\\\\.)*\"", "\"\"", stripped)
    for a, b in (("{", "}"), ("(", ")")):
        if stripped.count(a) != stripped.count(b):
            errors.append("unbalanced %s%s: %d vs %d" % (a, b, stripped.count(a), stripped.count(b)))
    # 2) 所有引用到的 24 位 ID 都必须有定义
    defs = set(re.findall(r"^\t\t([0-9A-F]{24})\s*(?:/\*.*?\*/)?\s*=\s*\{", text, flags=re.M))
    used = set(re.findall(r"\b([0-9A-F]{24})\b", stripped))
    missing = sorted(used - defs)
    unused = sorted(defs - used)
    if missing:
        errors.append("referenced but not defined: %s" % ", ".join(missing))
    # 3) 源文件/资源是否齐全
    for name in SWIFT_FILES:
        if name not in text:
            errors.append("Swift file missing in pbxproj: " + name)
        if not os.path.exists(os.path.join(HERE, "Jingting2027", name)):
            errors.append("Swift file missing on disk: " + name)
    for rel in ("Jingting2027/Info.plist", "Jingting2027/Assets.xcassets", "Jingting2027/www/index.html"):
        if not os.path.exists(os.path.join(HERE, rel)):
            errors.append("missing: " + rel)
    if "project.pbxproj" in text:
        pass
    # 4) scheme 指向的 target UUID 必须存在
    target = uid("target:Jingting2027")
    if os.path.exists(SCHEME):
        with open(SCHEME, "r", encoding="utf-8") as f:
            sc = f.read()
        if target not in sc:
            errors.append("scheme BlueprintIdentifier mismatch")
        if target not in defs:
            errors.append("target UUID not defined")
    else:
        errors.append("scheme missing: " + SCHEME)
    if errors:
        print("CHECK FAILED:")
        for e in errors:
            print("  - " + e)
        return 1
    print("CHECK PASS: pbxproj braces balanced, %d objects, %d referenced IDs all defined%s" % (
        len(defs), len(used), (", unused=" + str(len(unused))) if unused else ""))
    if unused:
        print("  note: defined-but-unreferenced IDs: " + ", ".join(unused))
    return 0


if __name__ == "__main__":
    if "--check" in sys.argv:
        sys.exit(check())
    write_files()
    sys.exit(check())
