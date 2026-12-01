import {createContext,useCallback,useContext,useLayoutEffect,useMemo,useRef,type ReactNode,type RefObject} from 'react';
import {Modal,Platform,StyleSheet,useWindowDimensions,View,type ModalProps} from 'react-native';
import {Gesture,GestureDetector,GestureHandlerRootView} from 'react-native-gesture-handler';
import Animated,{cancelAnimation,useAnimatedStyle,useReducedMotion,useSharedValue,withSpring} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {completesBackSwipe} from './gestures';
import {SPRING} from './motion';
import {c} from './theme';

export const iosSwipeBack=Platform.OS==='ios';
const EDGE_WIDTH=26;
const BackOverride=createContext<RefObject<(() => void)|null>|null>(null);

/** A child pane that shares the parent modal can handle Back before the modal closes. */
export function useSwipeBackAction(action?:()=>void){
 const override=useContext(BackOverride),latest=useRef(action),active=!!action;
 latest.current=action;
 useLayoutEffect(()=>{
  if(!override||!active)return;
  const back=()=>latest.current?.();
  override.current=back;
  return()=>{if(override.current===back)override.current=null;};
 },[override,active]);
}

type SwipeBackProps={children:ReactNode;onBack?:()=>void;animate?:boolean};

export function SwipeBack(props:SwipeBackProps){
 return iosSwipeBack?<SwipeBackSurface {...props}/>:<>{props.children}</>;
}

function SwipeBackSurface({children,onBack,animate=true}:SwipeBackProps){
 const reduced=useReducedMotion(),{width}=useWindowDimensions(),offset=useSharedValue(0);
 const latest=useRef(onBack),override=useRef<(() => void)|null>(null),enabled=!!onBack,showMotion=animate&&!reduced;
 latest.current=onBack;
 const back=useCallback(()=>{
  if(latest.current)(override.current??latest.current)();
 },[]);
 const pan=useMemo(()=>Gesture.Pan().enabled(enabled).hitSlop({left:0,width:EDGE_WIDTH}).maxPointers(1)
  .activeOffsetX(12).failOffsetX(-10).failOffsetY([-14,14])
  .onStart(()=>{if(showMotion)cancelAnimation(offset);})
  .onUpdate(event=>{if(showMotion)offset.set(Math.min(42,Math.max(0,event.translationX)*0.45));})
  .onEnd((event,success)=>{
   if(success&&completesBackSwipe(event.translationX,event.translationY,event.velocityX,width))scheduleOnRN(back);
  })
  .onFinalize(()=>{if(showMotion)offset.set(withSpring(0,SPRING.settle));}),[back,enabled,offset,showMotion,width]);
 const motion=useAnimatedStyle(()=>({transform:[{translateX:showMotion?offset.get():0}]}));
 return <View style={[s.root,animate&&s.background]}>
  <GestureDetector gesture={pan}>
   <Animated.View collapsable={false} style={[s.root,motion]}><BackOverride.Provider value={override}>{children}</BackOverride.Provider></Animated.View>
  </GestureDetector>
 </View>;
}

type BackModalProps=Omit<ModalProps,'onRequestClose'>&{onRequestClose:()=>void;onSwipeBack?:(()=>void)|null;swipeEnabled?:boolean;swipeMotion?:boolean};

/** Modals have their own native view hierarchy and need a gesture root of their own. */
export function BackModal({children,onRequestClose,onSwipeBack=onRequestClose,swipeEnabled=true,swipeMotion=true,...props}:BackModalProps){
 return <Modal {...props} onRequestClose={onRequestClose}>
  <GestureHandlerRootView style={s.root}>
   {onSwipeBack===null?children:
    <SwipeBack onBack={props.visible!==false&&swipeEnabled?onSwipeBack:undefined} animate={swipeMotion}>{children}</SwipeBack>}
  </GestureHandlerRootView>
 </Modal>;
}

const s=StyleSheet.create({root:{flex:1},background:{backgroundColor:c.bg}});
