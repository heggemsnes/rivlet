/**
 * Which core types and properties a `.riv` file may hold. The numbers are part of the public file
 * format; they are read from the headers that the open-source Rive runtime (MIT) generates.
 */

/** `key:name:parent key`, for every core type. A parent of 0 is the root of all types. */
const TYPES = `
1:Artboard:409 2:Node:38 3:Shape:13 4:Ellipse:15 5:StraightVertex:14 6:CubicDetachedVertex:36 7:Rectangle:15
8:Triangle:15 9:BindableProperty:0 10:Component:0 11:ContainerComponent:10 12:Path:2 13:Drawable:2 14:PathVertex:107
15:ParametricPath:12 16:PointsPath:620 17:RadialGradient:22 18:SolidColor:10 19:GradientStop:10 20:Fill:21
21:ShapePaint:11 22:LinearGradient:11 23:Backboard:0 24:Stroke:21 25:KeyedObject:0 26:KeyedProperty:0 27:Animation:0
28:CubicEaseInterpolator:139 29:KeyFrame:0 30:KeyFrameDouble:170 31:LinearAnimation:27 34:CubicAsymmetricVertex:36
35:CubicMirroredVertex:36 36:CubicVertex:14 37:KeyFrameColor:170 38:TransformComponent:91 39:SkeletalComponent:38
40:Bone:39 41:RootBone:40 42:ClippingShape:10 43:Skin:11 44:Tendon:10 45:Weight:10 46:CubicWeight:45 47:TrimPath:10
48:DrawTarget:10 49:DrawRules:11 50:KeyFrameId:170 51:Polygon:15 52:Star:51 53:StateMachine:27
54:StateMachineComponent:0 55:StateMachineInput:54 56:StateMachineNumber:55 57:StateMachineLayer:54
58:StateMachineTrigger:55 59:StateMachineBool:55 60:LayerState:66 61:AnimationState:145 62:AnyState:60
63:EntryState:60 64:ExitState:60 65:StateTransition:66 66:StateMachineLayerComponent:0 67:TransitionInputCondition:476
68:TransitionTriggerCondition:67 69:TransitionValueCondition:67 70:TransitionNumberCondition:69
71:TransitionBoolCondition:69 72:BlendState:60 73:BlendStateDirect:72 74:BlendAnimation:0 75:BlendAnimation1D:74
76:BlendState1DInput:527 77:BlendAnimationDirect:74 78:BlendStateTransition:65 79:Constraint:10
80:TargetedConstraint:79 81:IKConstraint:80 82:DistanceConstraint:80 83:TransformConstraint:90 84:KeyFrameBool:170
85:TransformComponentConstraint:90 86:TransformComponentConstraintY:85 87:TranslationConstraint:86
88:ScaleConstraint:86 89:RotationConstraint:85 90:TransformSpaceConstraint:80 91:WorldTransformComponent:11
92:NestedArtboard:13 93:NestedAnimation:11 95:NestedStateMachine:93 96:NestedSimpleAnimation:97
97:NestedLinearAnimation:93 98:NestedRemapAnimation:97 99:Asset:0 100:Image:13 103:FileAsset:99 104:DrawableAsset:103
105:ImageAsset:104 106:FileAssetContents:0 107:Vertex:11 108:MeshVertex:107 109:Mesh:11 110:ScriptedTransition:603
111:ContourMeshVertex:108 113:PaintImage:10 114:StateMachineListenerSingle:654 115:ListenerTriggerChange:116
116:ListenerInputChange:125 117:ListenerBoolChange:116 118:ListenerNumberChange:116 121:NestedInput:10
122:NestedTrigger:121 123:NestedBool:121 124:NestedNumber:121 125:ListenerAction:0 126:ListenerAlignTarget:125
127:CustomPropertyNumber:167 128:Event:548 129:CustomPropertyBoolean:167 130:CustomPropertyString:167
131:OpenUrlEvent:128 134:Text:13 135:TextValueRun:10 136:BitmapCache:10 137:TextStylePaint:573
138:CubicValueInterpolator:139 139:CubicInterpolator:175 141:FontAsset:103 142:KeyFrameString:170 144:TextStyleAxis:10
145:AdvanceableState:60 147:Solo:2 148:Joystick:10 153:SelectionStyle:0 154:LayerMask:10
155:ListenerInputTypePointerButton:658 156:StringTemplateArgument:0 157:StringTemplateArgumentString:156
158:TextModifierRange:11 159:TextModifierGroup:11 160:TextModifier:10 161:TextShapeModifier:160
162:TextVariationModifier:161 163:CubicInterpolatorComponent:10 164:TextStyleFeature:10 165:FollowPathConstraint:90
167:CustomProperty:10 168:ListenerFireEvent:125 169:StateMachineFireEvent:615 170:InterpolatingKeyFrame:29
171:KeyFrameCallback:29 174:ElasticInterpolator:175 175:KeyFrameInterpolator:0 176:StringTemplateArgumentNumber:156
177:DataConverterStringTemplate:488 195:ScriptInputBytes:167 198:ScriptExport:167 199:ScriptInputComponent:167
205:ScriptInputVector:167 207:TextStyleDecoration:11 406:AudioAsset:422 407:AudioEvent:128 409:LayoutComponent:13
420:LayoutComponentStyle:1056 422:ExportAudio:103 426:ViewModelInstanceColor:428 427:ViewModelInstanceListItem:0
428:ViewModelInstanceValue:10 429:ViewModelComponent:0 430:ViewModelProperty:429 431:ViewModelPropertyNumber:430
432:ViewModelInstanceEnum:428 433:ViewModelInstanceString:428 434:ViewModelPropertyList:430 435:ViewModel:429
436:ViewModelPropertyViewModel:430 437:ViewModelInstance:11 438:DataEnumCustom:510 439:ViewModelPropertyEnumCustom:509
440:ViewModelPropertyColor:430 441:ViewModelInstanceList:428 442:ViewModelInstanceNumber:428
443:ViewModelPropertyString:430 444:ViewModelInstanceViewModel:428 445:DataEnumValue:0 446:DataBind:0
447:DataBindContext:446 448:ViewModelPropertyBoolean:430 449:ViewModelInstanceBoolean:428 450:KeyFrameUint:170
451:NestedArtboardLeaf:92 452:NestedArtboardLayout:92 471:BindablePropertyString:9 472:BindablePropertyBoolean:9
473:BindablePropertyNumber:9 474:BindablePropertyEnum:9 475:BindablePropertyColor:9 476:TransitionCondition:0
477:TransitionComparator:0 478:TransitionPropertyComparator:477 479:TransitionPropertyViewModelComparator:478
480:TransitionValueComparator:477 481:TransitionValueBooleanComparator:480 482:TransitionViewModelCondition:476
483:TransitionValueColorComparator:480 484:TransitionValueNumberComparator:480 485:TransitionValueEnumComparator:601
486:TransitionValueStringComparator:480 487:ListenerViewModelChange:125 488:DataConverter:0
489:DataConverterRounder:488 490:DataConverterToString:488 491:NSlicerTileMode:10 492:Axis:10 493:NSlicer:11
494:AxisY:492 495:AxisX:492 496:TransitionPropertyArtboardComparator:478 497:TransitionArtboardCondition:482
498:DataConverterGroupItem:0 499:DataConverterGroup:488 500:DataConverterOperationValue:516
501:ViewModelInstanceTrigger:428 502:ViewModelPropertyTrigger:430 503:BindablePropertyTrigger:567
504:DataConverterTrigger:488 505:TransitionValueTriggerComparator:480 506:DashPath:11 507:Dash:10 508:NSlicedNode:2
509:ViewModelPropertyEnum:430 510:DataEnum:0 511:ViewModelPropertyEnumSystem:509 512:DataEnumSystem:510
513:ForegroundLayoutDrawable:13 514:DataConverterSystemDegsToRads:500 515:DataConverterSystemNormalizer:500
516:DataConverterOperation:488 517:DataConverterOperationViewModel:516 519:DataConverterRangeMapper:488
520:DraggableConstraint:79 521:ScrollConstraint:520 522:ScrollBarConstraint:520 523:ScrollPhysics:10
524:ClampedScrollPhysics:523 525:ElasticScrollPhysics:523 527:BlendState1D:72 528:BlendState1DViewModel:527
529:ScriptAsset:971 530:DataConverterStringPad:488 531:DataConverterStringRemoveZeros:488
532:DataConverterStringTrim:488 533:Feather:11 534:DataConverterInterpolator:488 535:DataConverterBooleanNegate:488
536:DataConverterFormula:488 537:FormulaToken:0 538:FormulaTokenArgumentSeparator:537 539:FormulaTokenParenthesis:537
540:FormulaTokenParenthesisClose:539 541:FormulaTokenOperation:537 542:FormulaTokenFunction:539
543:FormulaTokenValue:537 544:FormulaTokenParenthesisOpen:539 545:FormulaTokenInput:537 546:TextTargetModifier:160
547:TextFollowPathModifier:546 548:CustomPropertyGroup:11 559:ArtboardComponentList:13 563:ViewModelPropertySymbol:430
564:ViewModelPropertySymbolListIndex:563 565:ViewModelInstanceSymbol:428 566:ViewModelInstanceSymbolListIndex:565
567:BindablePropertyInteger:9 568:DataConverterNumberToList:488 569:TextInput:13 570:TextInputDrawable:13
571:TextInputCursor:570 572:TextInputText:570 573:TextStyle:1100 574:TextInputSelection:570
575:TextInputSelectedText:570 584:ViewModelPropertyAsset:430 585:ViewModelPropertyAssetImage:584
586:ViewModelInstanceAsset:428 587:ViewModelInstanceAssetImage:586 588:BindablePropertyAsset:596
590:BindablePropertyList:9 591:DataConverterListToLength:488 592:CustomPropertyColor:167
593:TransitionSelfComparator:477 596:BindablePropertyId:9 597:BindablePropertyArtboard:596
598:ViewModelPropertyArtboard:430 599:ViewModelInstanceArtboard:428 601:TransitionValueIdComparator:480
602:TransitionValueAssetComparator:601 603:ScriptedDrawable:13 606:ArtboardComponentListOverride:10
611:ScriptInputNumber:127 612:ScriptInputViewModelProperty:167 613:CustomPropertyTrigger:167
614:StateMachineFireTrigger:615 615:StateMachineFireAction:0 616:CustomPropertyEnum:167 617:DataConverterToNumber:488
618:ScriptInputTrigger:613 619:ListPath:620 620:PointsCommonPath:12 621:ScriptInputArtboard:167
625:ListFollowPathConstraint:165 626:ScriptInputColor:592 627:ScriptInputString:130 629:ScriptedDataConverter:488
630:TransitionValueArtboardComparator:601 631:ScriptInputBoolean:129 637:ScriptedLayout:603 640:ScriptedPathEffect:11
642:ManifestAsset:103 643:DataBindPath:0 644:TargetEffect:10 645:GroupEffect:11 646:ScriptedListenerAction:125
647:ScriptedTransitionCondition:476 648:ArtboardListMapRule:10 649:BlobAsset:103 652:FocusActionTarget:671
653:FocusData:10 654:StateMachineListener:54 658:ListenerInputType:0 659:ListenerInputTypeEvent:658
660:ListenerInputTypeViewModel:658 662:BindablePropertyViewModel:596 663:UserInput:0 664:KeyboardInput:663
665:ListenerInputTypeKeyboard:658 666:ListenerInputTypeText:658 667:TransitionPropertyComponentComparator:478
668:SemanticData:10 669:ListenerInputTypeSemantic:658 670:SemanticInput:663 671:FocusAction:125
672:FocusActionTraversal:671 970:ShaderAsset:971 971:TextAsset:103 972:ScriptedInterpolator:175
973:ListenerInputTypeGamepad:658 974:GamepadInput:663 1034:ViewModelPropertyAssetFont:584
1035:ViewModelInstanceAssetFont:586 1037:FocusActionClear:671 1038:TransitionFocusCondition:482
1039:ComponentOrigin:10 1043:ViewModelPropertyAssetBlob:584 1044:ViewModelInstanceAssetBlob:586
1056:LayoutSizingStyle:10 1057:LayoutNodeStyle:1056 1058:GridTrack:10 1066:LayoutParticipant:1057 1067:KeyFrameInt:170
1068:GridItemPlacement:10 1069:TextStyleBackground:11 1071:ScriptModuleAsset:103 1089:AngularGradient:22
1100:TextStyleReference:11 1101:TextStyleGlobal:1100
`;

export type Backing = "uint" | "string" | "float" | "color";

/** Property keys by how their values are stored. Booleans and ids are uints; bytes are strings. */
const PROPERTIES: Record<Backing, string> = {
  uint: `
5 23 32 40 41 48 49 50 51 53 56 57 59 60 61 62 67 68 69 92 93 94 95 102 103 110 111 112 113 117 119 120 121 122 125
128 129 141 149 151 152 155 156 158 160 164 165 167 168 171 173 174 175 178 179 180 181 188 189 190 191 192 193 194
195 196 197 198 201 204 206 221 222 224 225 227 228 236 237 238 240 245 249 269 270 271 272 273 279 281 284 287 289
296 298 301 302 312 313 315 316 320 325 326 333 335 349 350 356 357 364 365 376 377 378 389 392 393 399 400 405 408
412 414 415 418 419 420 446 449 450 451 452 453 454 455 456 457 459 460 461 466 467 468 470 487 489 490 493 494 535
536 537 538 541 546 549 550 554 560 565 566 574 577 583 586 587 589 590 591 593 596 597 598 599 604 605 606 607 608
609 610 611 612 613 614 615 616 617 618 619 620 621 622 623 624 625 626 627 628 629 630 631 632 634 637 639 647 650
653 655 656 660 665 666 667 668 669 672 673 676 677 679 682 683 685 686 687 689 691 693 703 705 708 709 713 714 715
722 724 725 726 727 731 734 743 745 746 747 748 752 757 758 764 765 770 775 776 778 779 782 800 814 816 823 824 835
846 848 850 851 856 858 861 862 863 870 872 873 874 875 876 887 891 892 893 895 912 914 921 922 930 931 932 934 935
952 953 954 955 956 957 962 965 966 971 972 973 974 977 978 979 980 981 982 986 987 988 989 990 991 992 993 994 995
996 997 998 1000 1001 1002 1003 1004 1005 1006 1007 1008 1009 1010 1011 1014 1015 1018 1019 1020 1021 1022 1025 1026
1027 1028 1033 1045 1046 1047 1048 1049 1050 1059 1061 1062 1064 1068 1073 1074 1075 1076 1077 1078 1087 1094 1095
1098 1099 1125 1127 1129 1132 1137 1138 1148 1149 1152
`,
  string: `
4 55 138 203 212 223 246 248 268 280 359 362 481 482 485 486 557 561 572 578 579 582 588 635 654 662 711 744 766 817
866 868 871 911 920 926 963 983 984 985 1124 1126 1128 1135 1136
`,
  float: `
7 8 9 10 11 12 13 14 15 16 17 18 20 21 24 25 26 31 33 34 35 39 42 46 47 58 63 64 65 66 70 79 80 81 82 83 84 85 86 87
89 90 91 96 97 98 99 100 101 104 105 106 107 108 109 114 115 116 123 124 126 127 140 157 161 162 163 166 172 177 182
183 184 185 186 187 199 200 202 207 208 215 216 229 239 243 274 285 286 288 292 297 299 300 303 304 305 306 307 308
317 318 319 321 322 323 324 327 328 329 330 331 332 334 336 337 338 339 340 363 366 367 368 369 370 371 372 373 380
381 390 406 407 410 411 416 417 448 458 462 463 464 465 483 498 499 500 501 502 503 504 505 506 507 508 509 510 511
512 513 514 515 516 517 518 519 523 524 530 575 592 636 640 641 642 643 644 645 652 663 664 675 681 690 692 697 698
699 700 706 707 716 717 718 719 728 729 730 749 750 751 756 759 760 761 762 763 777 781 783 784 785 786 806 807 808
809 810 811 818 859 860 864 865 888 889 894 907 908 975 976 1023 1024 1029 1040 1041 1057 1058 1063 1065 1066 1067
1069 1070 1071 1103 1104 1105 1106 1107 1144 1145 1146 1150 1151 1212
`,
  color: `
37 38 88 447 555 638 651 836
`,
};

type CoreType = { name: string; parent: number };

const types = new Map<number, CoreType>(
  TYPES.trim().split(/\s+/).map((entry) => {
    const [key, name, parent] = entry.split(":");
    return [Number(key), { name: name ?? "", parent: Number(parent) }];
  }),
);

const backings = new Map<number, Backing>(
  (Object.keys(PROPERTIES) as Backing[]).flatMap((backing) =>
    PROPERTIES[backing].trim().split(/\s+/).map((key): [number, Backing] => [Number(key), backing]),
  ),
);

export function typeName(key: number): string | undefined {
  return types.get(key)?.name;
}

export function knownBacking(property: number): Backing | undefined {
  return backings.get(property);
}

/** Whether the type `key` is `ancestor` or inherits from it. */
export function isA(key: number, ancestor: number): boolean {
  for (let at = key; at !== 0; at = types.get(at)?.parent ?? 0) if (at === ancestor) return true;
  return false;
}
